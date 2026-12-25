/*
 * Live view controller: renders the rolling window of the shared Live data (LiveStore / LiveCore) with
 * PeriodChartCore, one ECharts instance per [Charts] chart shown in the Live view (containers
 * "live_<chartId>Chart" in #liveView). MQTT values reach the store via site.js.
 */
const LiveCharts = (function () {
    "use strict";
    const core = LiveCore;
    const chartCore = PeriodChartCore;
    const VIEW = "live";
    const RENDER_DELAY_MS = 1000;
    const SCROLL_RENDER_DELAY_MS = 100;
    const ROLL_INTERVAL_MS = 60000;
    const instances = {};   // chartId -> {chart, element, timestamp, hover, hovered, rendered}
    let state = null;
    let chartsConfig = null;
    let renderTimer = null;
    let deferred = false;
    let fullRender = false;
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
                let chart = echarts.init(element, CHART_THEME, chartInitOptions({locale: typeof eChartsLocale !== "undefined" ? eChartsLocale : undefined}));
                let stamp = timestampDiv();
                element.appendChild(stamp.outer);
                entry = {chart: chart, element: element, timestamp: stamp.inner, hover: null, hovered: false, rendered: false,
                    dirty: false};
                instances[chartId] = entry;
                bindMarkerHover(entry);
                bindToolbox(entry);
                observeVisibility(element, function (visible) {
                    if (visible && entry.dirty) {
                        scheduleRender(SCROLL_RENDER_DELAY_MS);
                    }
                });
            }
            parent.appendChild(entry.element);   // keeps the configured order
        }
    }

    function timestampText() {
        let ms = lastUpdateMs || (state !== null ? state.serverEnd * 1000 : 0);
        return ms > 0 && typeof formatDateTime === "function" ? formatDateTime(ms, stationTimezone) : "";
    }

    function render() {
        DebugLog.time("liveRender", renderNow);
    }

    function renderNow() {
        renderTimer = null;
        if (state === null) {
            return;
        }
        if (LiveStore.held()) {
            // page hidden / server reload running: rendered once at LiveStore.release()
            deferred = true;
            return;
        }
        deferred = false;
        let full = fullRender;
        fullRender = false;
        let now = Date.now();
        core.prune(state, now);
        let data = null;
        let env = PeriodCharts.env(VIEW);
        let stamp = timestampText();
        for (let chartId of liveChartIds()) {
            let entry = instances[chartId];
            if (entry === undefined || entry.chart.isDisposed()) {
                continue;
            }
            // off-screen charts are drawn when scrolled into view; hidden (empty) charts are re-checked on
            // every server load
            if (!isInView(entry.element) && !(full && entry.element.classList.contains("d-none"))) {
                entry.dirty = true;
                continue;
            }
            entry.dirty = false;
            if (data === null) {
                data = DebugLog.time("liveData", function () {
                    return core.buildViewData(state, now, {offsetSeconds: offsetSeconds});
                });
            }
            let chartConfig = chartsConfig.charts[chartId];
            try {
                let built = DebugLog.time("chartBuild", function () {
                    return chartCore.buildOption({
                        view: VIEW,
                        data: data,
                        chartConfig: chartConfig,
                        env: env,
                        toolbox: entry.hovered,
                        legendSelected: entry.rendered ? legendSelected(entry.chart) : undefined,
                    });
                });
                let visible = chartCore.showEmpty(chartConfig, data, env) || chartCore.hasData(built.series);
                entry.element.classList.toggle("d-none", !visible);
                if (!visible) {
                    continue;
                }
                if (entry.rendered) {
                    // keeps a toolbox zoom; series and y axes may change in number
                    built.option.animation = false;
                    DebugLog.time("chartSetOption", function () {
                        entry.chart.setOption(built.option, {replaceMerge: ["series", "yAxis"]});
                    });
                } else {
                    DebugLog.time("chartInit", function () {
                        entry.chart.resize();
                        entry.chart.setOption(built.option, {notMerge: true});
                    });
                    entry.rendered = true;
                }
                DebugLog.time("chartAlign", function () { chartCore.alignAxes(entry.chart, built); });
                entry.hover = built.hover;
                entry.timestamp.textContent = stamp;
            } catch (err) {
                console.log("live charts: could not render chart " + chartId, err);
                entry.element.classList.add("d-none");
            }
        }
    }

    function scheduleRender(delayMs) {
        if (renderTimer === null) {
            renderTimer = setTimeout(render, delayMs === undefined ? RENDER_DELAY_MS : delayMs);
        }
    }

    /** Rebuilds the charts for the newly loaded server window (LiveStore). */
    function reload() {
        if (renderTimer !== null) {
            clearTimeout(renderTimer);
            renderTimer = null;
        }
        let data = typeof weewxData !== "undefined" ? weewxData : null;
        state = LiveStore.state();
        chartsConfig = state !== null && data && data.period_charts ? data.period_charts : null;
        if (chartsConfig === null) {
            state = null;
        }
        buildContainers();
        fullRender = true;
        render();
    }

    LiveStore.subscribe(function (event) {
        if (event.type === "load") {
            DebugLog.log("live", "load event");
            lastUpdateMs = Math.max(lastUpdateMs, event.timestampMs || 0);
            reload();
        } else if ((event.changed || deferred) && state !== null) {
            lastUpdateMs = Math.max(lastUpdateMs, event.timestampMs || 0);
            scheduleRender();
        }
    });

    function resize() {
        let live = container();
        if (live === null || live.classList.contains("d-none")) {
            return;
        }
        for (let chartId of Object.keys(instances)) {
            DebugLog.time("chartResize", function () { resizeChartIfNeeded(instances[chartId].chart); });
        }
    }

    onWindowResize(resize);
    // keeps the window rolling when no MQTT values arrive
    setInterval(function () {
        if (state !== null) {
            scheduleRender();
        }
    }, ROLL_INTERVAL_MS);

    return {
        instances: instances,
        resize: resize,
        state: function () { return state; },
    };
}());
