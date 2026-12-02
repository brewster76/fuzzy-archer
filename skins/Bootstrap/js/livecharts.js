/*
 * Live view controller: renders the rolling window of weewxData.live (LiveCore) with PeriodChartCore,
 * one ECharts instance per [Charts] chart shown in the Live view (containers "live_<chartId>Chart"
 * in #liveView). MQTT values (site.js) arrive via addPayload().
 */
const LiveCharts = (function () {
    "use strict";
    const core = LiveCore;
    const chartCore = PeriodChartCore;
    const VIEW = "live";
    const RENDER_DELAY_MS = 1000;
    const ROLL_INTERVAL_MS = 60000;
    const instances = {};   // chartId -> {chart, element, timestamp, hover, hovered, rendered}
    let state = null;
    let chartsConfig = null;
    let sources = {};
    let renderTimer = null;
    let lastUpdateMs = 0;

    function zone() {
        return PeriodCharts.zone();
    }

    function container() {
        return document.getElementById("liveView");
    }

    function dateTime(seconds) {
        return luxon.DateTime.fromSeconds(seconds, {zone: zone()});
    }

    /** UTC offset (s) of the station time zone at t (s): wall-clock grid of aggregated series. */
    function offsetSeconds(t) {
        return dateTime(t).offset * 60;
    }

    /** Local day (start, end] (s) containing t: daily min/max markers. */
    function dayBounds(t) {
        let start = dateTime(t - 1).startOf("day");
        return [start.toSeconds(), start.plus({days: 1}).toSeconds()];
    }

    function legendSelected(chart) {
        let option = chart.getOption();
        if (option && Array.isArray(option.legend) && option.legend[0] && option.legend[0].selected) {
            return option.legend[0].selected;
        }
        return undefined;
    }

    /** Min/max mark point labels: show their details instead of the axis values while hovered. */
    function bindMarkerHover(entry) {
        let chart = entry.chart;
        chart.on("mouseover", {componentType: "markPoint"}, function (params) {
            if (entry.hover && entry.hover.enter(params.seriesIndex, params.name) && params.event) {
                chart.dispatchAction({type: "showTip", x: params.event.offsetX, y: params.event.offsetY});
            }
        });
        chart.on("mouseout", {componentType: "markPoint"}, function () {
            if (entry.hover && entry.hover.leave()) {
                chart.dispatchAction({type: "hideTip"});
            }
        });
    }

    /** The toolbox (zoom) is only shown while the pointer is over the chart. */
    function bindToolbox(entry) {
        let toggle = function (show) {
            entry.hovered = show;
            if (!entry.chart.isDisposed() && entry.rendered) {
                entry.chart.setOption({toolbox: {show: show}});
            }
        };
        entry.element.addEventListener("mouseenter", function () { toggle(true); });
        entry.element.addEventListener("mouseleave", function () { toggle(false); });
    }

    function timestampDiv() {
        let outer = document.createElement("div");
        outer.className = "chartTimestampOuter";
        let inner = document.createElement("div");
        inner.className = "chartTimestamp";
        outer.appendChild(inner);
        return {outer: outer, inner: inner};
    }

    function liveChartIds() {
        if (chartsConfig === null) {
            return [];
        }
        return (chartsConfig.order || []).filter(function (chartId) {
            let chartConfig = chartsConfig.charts[chartId];
            return chartConfig !== undefined && chartCore.chartShown(chartConfig, VIEW);
        });
    }

    function dispose(chartId) {
        let entry = instances[chartId];
        if (entry !== undefined) {
            if (!entry.chart.isDisposed()) {
                entry.chart.dispose();
            }
            if (entry.element.parentNode !== null) {
                entry.element.parentNode.removeChild(entry.element);
            }
            delete instances[chartId];
        }
    }

    /** Creates missing chart containers in config order, removes containers of charts no longer shown. */
    function buildContainers() {
        let parent = container();
        let ids = liveChartIds();
        for (let chartId of Object.keys(instances)) {
            if (ids.indexOf(chartId) < 0 || parent === null) {
                dispose(chartId);
            }
        }
        if (parent === null) {
            return;
        }
        for (let chartId of ids) {
            let entry = instances[chartId];
            if (entry === undefined || entry.chart.isDisposed()) {
                let element = document.createElement("div");
                element.id = "live_" + chartId + "Chart";
                element.className = "chart liveChart";
                element.setAttribute("data-chart-id", chartId);
                let chart = echarts.init(element, null, {locale: typeof eChartsLocale !== "undefined" ? eChartsLocale : undefined});
                let stamp = timestampDiv();
                element.appendChild(stamp.outer);
                entry = {chart: chart, element: element, timestamp: stamp.inner, hover: null, hovered: false, rendered: false};
                instances[chartId] = entry;
                bindMarkerHover(entry);
                bindToolbox(entry);
            }
            parent.appendChild(entry.element);   // keeps the configured order
        }
    }

    function timestampText() {
        let ms = lastUpdateMs || (state !== null ? state.serverEnd * 1000 : 0);
        return ms > 0 && typeof formatDateTime === "function" ? formatDateTime(ms, stationTimezone) : "";
    }

    function render() {
        renderTimer = null;
        if (state === null) {
            return;
        }
        let now = Date.now();
        core.prune(state, now);
        let data = core.buildViewData(state, now, {offsetSeconds: offsetSeconds});
        let env = PeriodCharts.env(VIEW);
        let stamp = timestampText();
        for (let chartId of liveChartIds()) {
            let entry = instances[chartId];
            if (entry === undefined || entry.chart.isDisposed()) {
                continue;
            }
            let chartConfig = chartsConfig.charts[chartId];
            try {
                let built = chartCore.buildOption({
                    view: VIEW,
                    data: data,
                    chartConfig: chartConfig,
                    env: env,
                    toolbox: entry.hovered,
                    legendSelected: entry.rendered ? legendSelected(entry.chart) : undefined,
                });
                let visible = chartCore.showEmpty(chartConfig, data, env) || chartCore.hasData(built.series);
                entry.element.classList.toggle("d-none", !visible);
                if (!visible) {
                    continue;
                }
                if (entry.rendered) {
                    // keeps a toolbox zoom; series and y axes may change in number
                    built.option.animation = false;
                    entry.chart.setOption(built.option, {replaceMerge: ["series", "yAxis"]});
                } else {
                    entry.chart.resize();
                    entry.chart.setOption(built.option, {notMerge: true});
                    entry.rendered = true;
                }
                entry.hover = built.hover;
                entry.timestamp.textContent = stamp;
            } catch (err) {
                console.log("live charts: could not render chart " + chartId, err);
                entry.element.classList.add("d-none");
            }
        }
    }

    function scheduleRender() {
        if (renderTimer === null) {
            renderTimer = setTimeout(render, RENDER_DELAY_MS);
        }
    }

    /** (Re)loads the server window; called with every weewxData.json. */
    function load(data) {
        if (renderTimer !== null) {
            clearTimeout(renderTimer);
            renderTimer = null;
        }
        chartsConfig = data && data.period_charts ? data.period_charts : null;
        if (chartsConfig === null || !data.live || !data.config) {
            state = null;
            chartsConfig = null;
            buildContainers();
            return;
        }
        state = core.createState(data.live, {
            archiveInterval: data.config.archive_interval,
            timespan: Number(data.config.timespan || 24) * 3600,
            chartsConfig: chartsConfig,
        });
        sources = core.payloadSources(state, data.gauges);
        buildContainers();
        render();
    }

    function units() {
        return typeof weewxData !== "undefined" && weewxData ? weewxData : {};
    }

    /** MQTT value -> database unit of the observation. */
    function toDatabaseUnit(value, obs, source) {
        let env = PeriodCharts.env(VIEW);
        let data = units();
        let from;
        if (source.convertFunction !== undefined && source.convertFunction !== null && source.convertFunction !== "") {
            // convertFunction returns the display unit (as for the gauges)
            value = new Function("return " + source.convertFunction)()(value);
            from = source.targetUnit || env.targetUnit(obs.group);
        } else {
            from = data.source_unit_system ? data.source_unit_system[obs.group] : undefined;
        }
        if (!Number.isFinite(value)) {
            return NaN;
        }
        if (from === undefined || from === null || from === "" || from === obs.unit) {
            return value;
        }
        return env.canConvert(from, obs.unit) ? env.convert(value, from, obs.unit) : value;
    }

    /** Adds the values of one MQTT payload (timestamp in ms). */
    function addPayload(timestampMs, payload) {
        if (state === null || payload === null || typeof payload !== "object") {
            return;
        }
        let ts = timestampMs / 1000;
        let values = {};
        for (let key of Object.keys(sources)) {
            let raw = getValue(payload, sources[key].payloadKey);
            if (raw === null || raw === undefined || typeof raw === "object") {
                continue;
            }
            let value = toDatabaseUnit(Number.parseFloat(raw), state.obs[key], sources[key]);
            if (Number.isFinite(value)) {
                values[key] = value;
            }
        }
        let changed = false;
        for (let key of Object.keys(values)) {
            let obs = state.obs[key];
            let opts = {dayBounds: dayBounds};
            if (obs.dataType === "windDir") {
                opts.weight = values[obs.binding + "/windSpeed"];
            }
            changed = core.addValue(state, key, ts, values[key], opts) || changed;
        }
        if (changed) {
            lastUpdateMs = Math.max(lastUpdateMs, timestampMs);
            scheduleRender();
        }
    }

    function resize() {
        let live = container();
        if (live === null || live.classList.contains("d-none")) {
            return;
        }
        for (let chartId of Object.keys(instances)) {
            let entry = instances[chartId];
            if (!entry.chart.isDisposed()) {
                entry.chart.resize();
            }
        }
    }

    window.addEventListener("resize", resize);
    // keeps the window rolling when no MQTT values arrive
    setInterval(function () {
        if (state !== null) {
            scheduleRender();
        }
    }, ROLL_INTERVAL_MS);

    return {
        instances: instances,
        load: load,
        addPayload: addPayload,
        resize: resize,
        state: function () { return state; },
    };
}());
