/*
 * Period charts controller: renders the period file emitted by PeriodData into one ECharts instance
 * per [Charts] chart (containers "period_<chartId>Chart" created by periods.js).
 * Option building lives in periodchartcore.js; env() is shared with the Live view (livecharts.js).
 */
const PeriodCharts = (function () {
    "use strict";
    const views = PeriodViews;
    const chartCore = PeriodChartCore;
    const periodCore = PeriodCore;
    const LINK_HOVER_COLOR = "#0d6efd";
    const instances = {};   // chartId -> {chart, data}
    let lastEvent = null;
    let warnedConversions = {};

    function zone() {
        if (views.ctx.zone) {
            return views.ctx.zone;
        }
        let config = typeof weewxData !== "undefined" && weewxData ? weewxData.config : undefined;
        return periodCore.zoneName(config ? config.station_timezone : undefined);
    }

    function locale() {
        return typeof jsLocale !== "undefined" ? jsLocale : undefined;
    }

    function dateTime(ms) {
        return luxon.DateTime.fromMillis(ms, {zone: zone(), locale: locale()});
    }

    function isMidnight(d) {
        return d.hour === 0 && d.minute === 0 && d.second === 0;
    }

    /** Tooltip header "(start, end]": date only for whole days, otherwise date + times. */
    function formatInterval(startMs, endMs) {
        let start = dateTime(startMs);
        let end = dateTime(endMs);
        if (isMidnight(start) && isMidnight(end)) {
            let lastDay = end.minus({days: 1});
            let first = start.toLocaleString(luxon.DateTime.DATE_SHORT);
            return lastDay.hasSame(start, "day") ? start.toLocaleString({weekday: "short", day: "numeric", month: "numeric", year: "numeric"})
                : first + " \u2013 " + lastDay.toLocaleString(luxon.DateTime.DATE_SHORT);
        }
        let endText = end.hasSame(start, "day") || (isMidnight(end) && end.minus({days: 1}).hasSame(start, "day"))
            ? end.toLocaleString(luxon.DateTime.TIME_SIMPLE)
            : end.toLocaleString(luxon.DateTime.DATETIME_SHORT);
        return start.toLocaleString(luxon.DateTime.DATETIME_SHORT) + " \u2013 " + endText;
    }

    /** Tooltip header of a single point in time (min/max mark points). */
    function formatDateTime(ms) {
        return dateTime(ms).toLocaleString({weekday: "short", day: "numeric", month: "numeric", year: "numeric",
            hour: "numeric", minute: "2-digit"});
    }

    function axisLabel(view) {
        return function (value) {
            let d = dateTime(value);
            if (view === "year") {
                return d.day === 1 ? "{day|" + d.toFormat("LLL") + "}" : d.toFormat("d");
            }
            if (isMidnight(d)) {
                if (view === "week") {
                    return "{day|" + d.toFormat("ccc d") + "}";
                }
                return d.day === 1 && view === "month" ? "{day|" + d.toFormat("d LLL") + "}" : "{day|" + d.toFormat("d") + "}";
            }
            return d.toLocaleString(luxon.DateTime.TIME_24_SIMPLE);
        };
    }

    function canConvert(fromUnit, toUnit) {
        let key = fromUnit + "_To_" + toUnit;
        if (typeof window[key] === "function") {
            return true;
        }
        if (!warnedConversions[key]) {
            warnedConversions[key] = true;
            console.log("period charts: no unit conversion " + key + ", showing database unit");
        }
        return false;
    }

    function convert(value, fromUnit, toUnit) {
        let fn = window[fromUnit + "_To_" + toUnit];
        return typeof fn === "function" ? fn(value) : value;
    }

    function env(view) {
        let units = typeof weewxData !== "undefined" && weewxData && weewxData.units ? weewxData.units : {Groups: {}, Labels: {}};
        return {
            format: function (value, decimals) { return format(value, decimals); },
            unitString: function (shown, unit) { return getUnitString(shown, unit); },
            unitLabel: function (target) { return target && units.Labels ? units.Labels[target] : undefined; },
            targetUnit: function (group) { return group && units.Groups ? units.Groups[group] : undefined; },
            convert: convert,
            canConvert: canConvert,
            decode: function (text) { return typeof decodeHtml === "function" ? decodeHtml(text) : text; },
            text: function (key) { return views.text(key); },
            formatInterval: formatInterval,
            formatDateTime: formatDateTime,
            dayStartMs: function (text) {
                let d = luxon.DateTime.fromISO(text, {zone: zone()});
                return d.isValid ? d.startOf("day").toMillis() : NaN;
            },
            axisLabel: axisLabel(view),
            fontSize: function (px, fallback) { return remPx(px, fallback); },
            clipRect: function (rect, coordSys) { return echarts.graphic.clipRectByRect(rect, coordSys); },
        };
    }

    function container() {
        return document.getElementById("periodCharts");
    }

    function chartIds() {
        let config = views.ctx.chartsConfig;
        return config && Array.isArray(config.order) ? config.order : [];
    }

    function instance(chartId) {
        let entry = instances[chartId];
        if (entry !== undefined && !entry.chart.isDisposed()) {
            return entry;
        }
        let element = document.getElementById("period_" + chartId + "Chart");
        if (element === null) {
            return null;
        }
        let chart = echarts.init(element, CHART_THEME, {locale: typeof eChartsLocale !== "undefined" ? eChartsLocale : undefined});
        entry = {chart: chart, element: element, data: null, view: null, visible: false, hover: null, hovered: false,
            labelValues: [], linkHover: null};
        instances[chartId] = entry;
        bindMarkerHover(entry);
        bindAxisLinks(entry);
        bindToolbox(entry);
        return entry;
    }

    /** The toolbox (zoom) is only shown while the pointer is over the chart, like in the Live view. */
    function bindToolbox(entry) {
        let toggle = function (show) {
            entry.hovered = show;
            if (!entry.chart.isDisposed() && entry.visible) {
                entry.chart.setOption({toolbox: {show: show}});
            }
        };
        entry.element.addEventListener("mouseenter", function () { toggle(true); });
        entry.element.addEventListener("mouseleave", function () { toggle(false); });
    }

    function store() {
        return typeof PeriodData !== "undefined" && typeof PeriodData.store === "function" ? PeriodData.store() : null;
    }

    /** Drill-down target {view, id} of time axis label `tickIndex`, null if it has no data. */
    function axisLink(entry, tickIndex) {
        let ms = entry.labelValues[tickIndex];
        let s = store();
        if (!Number.isFinite(ms) || s === null) {
            return null;
        }
        let target = periodCore.drillDown(entry.view, ms, zone(), views.ctx.weekStart);
        return target && s.isSelectable(target.view, target.id) ? target : null;
    }

    function endLinkHover(entry) {
        if (entry.linkHover !== null) {
            entry.linkHover.el.setStyle("fill", entry.linkHover.fill);
            entry.linkHover = null;
        }
    }

    /** Time axis labels open the period below (year → month → week → day) when it has data. */
    function bindAxisLinks(entry) {
        let chart = entry.chart;
        chart.on("mouseover", {componentType: "xAxis"}, function (params) {
            let el = params.event && params.event.target;
            if (params.targetType !== "axisLabel" || !el || typeof el.setStyle !== "function") {
                return;
            }
            endLinkHover(entry);
            let target = axisLink(entry, params.tickIndex);
            // zrender shows a pointer on every event-enabled element
            el.cursor = target ? "pointer" : "default";
            chart.getZr().setCursorStyle(el.cursor);
            if (target) {
                entry.linkHover = {el: el, fill: el.style.fill};
                el.setStyle("fill", LINK_HOVER_COLOR);
            }
        });
        chart.on("mouseout", {componentType: "xAxis"}, function () {
            endLinkHover(entry);
        });
        chart.on("click", {componentType: "xAxis"}, function (params) {
            let target = params.targetType === "axisLabel" ? axisLink(entry, params.tickIndex) : null;
            if (target) {
                endLinkHover(entry);
                views.navigate(target.view, target.id);
            }
        });
    }

    /** Loads the manifest segments of all drill-down targets on the axis, so their labels become links. */
    function preloadLinkTargets(view, data) {
        let s = store();
        let axisSpan = data && (data.axis || data.period_span);
        if (s === null || !axisSpan || typeof s.ensureSegments !== "function" || s.manifest === null) {
            return;
        }
        let target = periodCore.drillDown(view, axisSpan.start * 1000, zone(), views.ctx.weekStart);
        if (target === null) {
            return;
        }
        let ids = periodCore.drillDownIds(view, axisSpan.start * 1000, axisSpan.end * 1000, zone(), views.ctx.weekStart);
        s.ensureSegments(target.view, s.segmentKeysFor(target.view, ids));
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
                // forces the axis tooltip to be rebuilt on the next mouse move
                chart.dispatchAction({type: "hideTip"});
            }
        });
    }

    function legendSelected(chart) {
        let option = chart.getOption();
        if (option && Array.isArray(option.legend) && option.legend[0] && option.legend[0].selected) {
            return option.legend[0].selected;
        }
        return undefined;
    }

    function clear() {
        lastEvent = null;
        for (let chartId of Object.keys(instances)) {
            let entry = instances[chartId];
            if (!entry.chart.isDisposed()) {
                entry.chart.clear();
            }
            entry.data = null;
            entry.visible = false;
        }
        let element = container();
        if (element !== null) {
            element.classList.add("d-none");
        }
    }

    function render(event) {
        lastEvent = event;
        let chartsElement = container();
        if (chartsElement !== null) {
            chartsElement.classList.remove("d-none");
        }
        let view = event.route.view;
        let chartsConfig = views.ctx.chartsConfig;
        let hasVisibleChart = false;
        for (let chartId of chartIds()) {
            let chartElement = document.getElementById("period_" + chartId + "Chart");
            let chartConfig = chartsConfig.charts[chartId];
            if (chartElement === null) {
                continue;
            }
            if (!chartCore.chartShown(chartConfig, view)) {
                chartElement.classList.add("d-none");
                let hidden = instances[chartId];
                if (hidden && !hidden.chart.isDisposed()) {
                    hidden.chart.clear();
                    hidden.data = null;
                    hidden.visible = false;
                }
                continue;
            }
            let entry = instances[chartId];
            try {
                let keepLegend = entry && !entry.chart.isDisposed()
                    && entry.view === view && entry.data !== null
                    ? legendSelected(entry.chart) : undefined;
                let built = chartCore.buildOption({
                    view: view,
                    data: event.data,
                    chartConfig: chartConfig,
                    env: env(view),
                    toolbox: entry !== undefined && entry.hovered === true,
                    legendSelected: keepLegend,
                });
                let visible = chartCore.showEmpty(chartConfig, event.data, env(view)) || chartCore.hasData(built.series);
                chartElement.classList.toggle("d-none", !visible);
                if (!visible) {
                    if (entry && !entry.chart.isDisposed()) {
                        entry.chart.clear();
                        entry.data = event.data;
                        entry.view = view;
                        entry.visible = false;
                    }
                    continue;
                }
                entry = instance(chartId);
                if (entry === null) {
                    continue;
                }
                entry.chart.resize();
                if (event.changed === false && entry.data === event.data && entry.view === view
                        && entry.visible) {
                    hasVisibleChart = true;
                    continue;   // same file object: nothing to redraw
                }
                for (let s of built.series) {
                    if (s.missing) {
                        console.log("period charts: series " + s.id + " of chart " + chartId + " not in period file");
                    }
                }
                entry.labelValues = [];
                entry.linkHover = null;
                if (periodCore.drillDown(view, 0, zone(), views.ctx.weekStart) !== null) {
                    // label index -> tick value, for the axis label click events (tickIndex)
                    let labelFormatter = built.option.xAxis.axisLabel.formatter;
                    let labelValues = entry.labelValues;
                    built.option.xAxis.axisLabel.formatter = function (value, index) {
                        labelValues[index] = value;
                        return labelFormatter(value, index);
                    };
                    built.option.xAxis.triggerEvent = true;
                }
                entry.chart.setOption(built.option, {notMerge: true});
                chartCore.alignAxes(entry.chart, built);
                entry.hover = built.hover;
                entry.data = event.data;
                entry.view = view;
                entry.visible = true;
                hasVisibleChart = true;
            } catch (err) {
                console.log("period charts: could not render chart " + chartId, err);
                chartElement.classList.add("d-none");
                if (entry && !entry.chart.isDisposed()) {
                    entry.chart.clear();
                    entry.data = null;
                    entry.visible = false;
                }
            }
        }
        if (chartsElement !== null) {
            chartsElement.classList.toggle("d-none", !hasVisibleChart);
        }
        if (hasVisibleChart) {
            preloadLinkTargets(view, event.data);
        }
    }

    function onEvent(event) {
        if (event.type === "clear") {
            clear();
        } else if (event.type === "data") {
            render(event);
        }
    }

    function resize() {
        let period = document.getElementById("periodView");
        if (period === null || period.classList.contains("d-none")) {
            return;
        }
        for (let chartId of Object.keys(instances)) {
            let entry = instances[chartId];
            if (!entry.chart.isDisposed()) {
                entry.chart.resize();
            }
        }
    }

    if (typeof PeriodData !== "undefined") {
        PeriodData.subscribe(onEvent);
    }
    window.addEventListener("resize", resize);

    return {
        instances: instances,
        env: env,
        zone: zone,
        resize: resize,
        lastEvent: function () { return lastEvent; },
    };
}());
