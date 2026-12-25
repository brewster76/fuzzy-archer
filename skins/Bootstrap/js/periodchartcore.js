/*
 * Charts: pure ECharts option building for the Live view and the Day/Week/Month/Year views
 * (docs/historic-data-contract.md, sections 3, 6 and 8.1). The Live view passes period-like data
 * built by livecore.js. No DOM access; formatting, unit conversion and
 * ECharts helpers are injected through `env`, so the module is testable with node.
 *
 * env = {
 *   format(value, decimals) -> string, unitString(shown, unitLabel) -> string,
 *   unitLabel(targetUnit) -> string | [singular, plural], targetUnit(group) -> unit,
 *   convert(value, fromUnit, toUnit) -> number, decode(text) -> text, text(key) -> string,
 *   formatInterval(startMs, endMs, resolution) -> string, formatDateTime(ms) -> string, axisLabel(valueMs) -> string,
 *   dayStartMs("YYYY-MM-DD") -> ms of the day start in station time (NaN if invalid),
 *   clipRect(rect, coordSys) -> rect | undefined,
 *   fontSize(px, fallbackPx) -> px scaled by the root font size (optional, unscaled without it)
 * }
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.PeriodChartCore = factory();
    }
}(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    const BASE_COLOR = "#111111";
    const BACKGROUND_COLOR = BASE_COLOR + "0a";
    const NIGHT_MODIFIER = 0x1a;
    const DAY_NIGHT = "__daynight";
    const PROVISIONAL_OPACITY = 0.45;
    const BAR_SEAM_OPACITY = 0.8;
    const X_MIN_INTERVAL = {day: 3 * 3600000, week: 86400000};
    // mark point labels within this fraction of either end of the time axis are aligned inwards
    const MARKER_EDGE_FRACTION = 0.1;
    // max label closer to the avg line than this fraction of the series' value range counts as overlapping
    const AVG_LABEL_CLEARANCE = 0.1;
    // Live charts: bottom margin (px) keeping the x axis labels clear of the update timestamp
    const LIVE_GRID_BOTTOM = 30;
    const AGGREGATE_LABELS = {
        min: "min",
        avg: "avg",
        max: "max",
        sum: "Sum",
        count: "Count",
        first: "First",
        last: "Last",
        vecavg: "avg",
        vecdir: "Vector direction",
    };

    function boolOption(value, defaultValue) {
        if (value === undefined || value === null || value === "") {
            return defaultValue;
        }
        if (typeof value === "boolean") {
            return value;
        }
        return String(value).trim().toLowerCase() === "true";
    }

    function numberOption(value, defaultValue) {
        if (value === undefined || value === null || value === "") {
            return defaultValue;
        }
        let number = Number(value);
        return Number.isFinite(number) ? number : defaultValue;
    }

    /** Configured font size (px at a 16 px root font size), scaled by env.fontSize if available. */
    function fontSizeOption(env, value, defaultValue) {
        let size = numberOption(value, defaultValue);
        return env && typeof env.fontSize === "function" ? env.fontSize(size, defaultValue) : size;
    }

    function asList(value) {
        if (value === undefined || value === null || value === "") {
            return [];
        }
        return Array.isArray(value) ? value : String(value).split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    }

    function escapeHtml(text) {
        return String(text).replace(/[&<>"']/g, function (c) {
            return {"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"}[c];
        });
    }

    function effectiveTarget(env, fromUnit, toUnit) {
        if (!fromUnit || !toUnit || fromUnit === toUnit || typeof env.canConvert !== "function") {
            return toUnit || fromUnit;
        }
        return env.canConvert(fromUnit, toUnit) ? toUnit : fromUnit;
    }

    function convertValue(env, value, fromUnit, toUnit) {
        if (value === null || value === undefined || !Number.isFinite(value)) {
            return null;
        }
        if (!fromUnit || !toUnit || fromUnit === toUnit) {
            return value;
        }
        let converted = env.convert(value, fromUnit, toUnit);
        return Number.isFinite(converted) ? converted : null;
    }

    /** Index of the point p with p.start < t <= p.end in points sorted by start, or -1. */
    function findPoint(points, t) {
        let lo = 0;
        let hi = points.length - 1;
        while (lo <= hi) {
            let mid = (lo + hi) >> 1;
            let p = points[mid];
            if (t <= p.start) {
                hi = mid - 1;
            } else if (t > p.end) {
                lo = mid + 1;
            } else {
                return mid;
            }
        }
        return -1;
    }

    /** Converted statistics of an observation: {name: {value, ms?, unitLabel, decimals}}. */
    function convertStats(env, observation, seriesTarget, seriesGroup) {
        let result = {};
        if (!observation || !observation.stats) {
            return result;
        }
        let statUnits = observation.stat_units || {};
        for (let name of Object.keys(observation.stats)) {
            let raw = observation.stats[name];
            if (raw === null || raw === undefined) {
                continue;
            }
            let unit = observation.unit;
            let group = observation.group;
            if (statUnits[name]) {
                unit = statUnits[name][0];
                group = statUnits[name][1];
            }
            let target = group === seriesGroup && seriesTarget ? seriesTarget : env.targetUnit(group) || unit;
            target = effectiveTarget(env, unit, target);
            let value = Array.isArray(raw) ? raw[0] : raw;
            let converted = convertValue(env, value, unit, target);
            if (converted === null) {
                continue;
            }
            result[name] = {
                value: converted,
                ms: Array.isArray(raw) && raw[1] !== null && raw[1] !== undefined ? raw[1] * 1000 : null,
                unitLabel: env.unitLabel(target),
                group: group,
            };
        }
        return result;
    }

    /** False when the chart is switched off for `view` ([[[<view>]]] show = false). */
    function chartShown(chartConfig, view) {
        let viewOptions = chartConfig && chartConfig.views ? chartConfig.views[view] : undefined;
        return !viewOptions || boolOption(viewOptions.show, true);
    }

    /** Chart options with the scalar overrides of [[[<view>]]] applied. */
    function effectiveChart(chartConfig, view) {
        let result = Object.assign({}, chartConfig || {});
        let viewOptions = chartConfig && chartConfig.views ? chartConfig.views[view] : undefined;
        if (viewOptions) {
            for (let key of Object.keys(viewOptions)) {
                if (key !== "show") {
                    result[key] = viewOptions[key];
                }
            }
        }
        return result;
    }

    /** Per-day extremes of a Live observation: [{name, value, ms}] (converted). */
    function convertExtremes(env, observation, target) {
        let result = [];
        if (!observation || !Array.isArray(observation.extremes)) {
            return null;
        }
        for (let day of observation.extremes) {
            for (let name of ["min", "max"]) {
                let raw = day[name];
                if (!Array.isArray(raw) || raw[1] === null || raw[1] === undefined) {
                    continue;
                }
                let value = convertValue(env, raw[0], observation.unit, target);
                if (value !== null) {
                    result.push({name: name, value: value, ms: raw[1] * 1000});
                }
            }
        }
        return result;
    }

    /**
     * Resolves the series of one chart for one view against a period file.
     * Returns [{id, label, plotType, color, decimals, yAxisIndex, unitLabel, group, resolution,
     *           aggregateType, points: [{start, end, value, provisional}] (ms, converted), stats, options, missing}]
     */
    function prepareSeries(chartConfig, data, view, env) {
        let prepared = [];
        let seriesConfigs = chartConfig && chartConfig.series ? chartConfig.series : {};
        let visible = function (id) {
            let options = seriesConfigs[id];
            let viewConfig = options && options.views ? options.views[view] : undefined;
            return viewConfig !== undefined && viewConfig.show !== false;
        };
        // series referenced by a visible series (dataReferences) are needed even if hidden
        let referenced = {};
        for (let seriesId of Object.keys(seriesConfigs)) {
            if (visible(seriesId)) {
                for (let ref of asList(seriesConfigs[seriesId].dataReferences)) {
                    if (ref !== seriesId) {
                        referenced[ref] = true;
                    }
                }
            }
        }
        for (let seriesId of Object.keys(seriesConfigs)) {
            let options = seriesConfigs[seriesId];
            let viewConfig = options.views ? options.views[view] : undefined;
            if (!viewConfig || (viewConfig.show === false && !referenced[seriesId])) {
                continue;
            }
            let fileSeries = data.series ? data.series[viewConfig.key] : undefined;
            let group = viewConfig.obs_group || (fileSeries ? fileSeries.group : options.obs_group);
            let target = viewConfig.target_unit || env.targetUnit(group) || (fileSeries ? fileSeries.unit : undefined);
            if (fileSeries) {
                target = effectiveTarget(env, fileSeries.unit, target);
            }
            let points = [];
            if (fileSeries && Array.isArray(fileSeries.points)) {
                for (let p of fileSeries.points) {
                    let value = p[2] === null ? null : convertValue(env, p[2], fileSeries.unit, target);
                    points.push({start: p[0] * 1000, end: p[1] * 1000, value: value, provisional: p[3] === 1});
                }
            }
            let observation = data.observations ? data.observations[viewConfig.observation] : undefined;
            let plotType = viewConfig.plot_type || options.plotType || "line";
            let ownReferences = asList(options.dataReferences).filter(function (ref) { return ref !== seriesId; });
            let baseLabel = env.decode(options.label || seriesId);
            let label = baseLabel;
            let aggregateType = viewConfig.aggregate_type;
            if (aggregateType && aggregateType !== "none") {
                label += " (" + env.text(AGGREGATE_LABELS[aggregateType] || aggregateType) + ")";
            }
            prepared.push({
                id: seriesId,
                label: label,
                baseLabel: baseLabel,
                plotType: plotType,
                // like Live: a scatter series without own references that another series references is
                // only a data source; hidden series are only loaded for their referencing series
                referenceOnly: viewConfig.show === false
                    || (plotType === "scatter" && ownReferences.length === 0 && referenced[seriesId] === true),
                color: options.lineColor,
                decimals: numberOption(options.decimals, group === "group_direction" ? 0 : 1),
                yAxisIndex: numberOption(options.yAxisIndex, 0),
                unitLabel: env.unitLabel(target),
                group: group,
                resolution: viewConfig.resolution,
                aggregateType: aggregateType || null,
                points: points,
                stats: convertStats(env, observation, target, group),
                // Live: min/max of every day instead of single period extremes
                extremes: convertExtremes(env, observation, target),
                options: options,
                missing: fileSeries === undefined,
            });
        }
        // Live naming of scatter series: "<reference> / <series>"
        for (let series of prepared) {
            if (series.plotType !== "scatter") {
                continue;
            }
            let refs = references(series, prepared);
            if (refs.length > 0) {
                series.label = refs.map(function (ref) { return ref.baseLabel; }).join(" / ") + " / " + series.label;
            }
        }
        return prepared;
    }

    /** Prepared series named by the dataReferences of `series`. */
    function references(series, all) {
        return asList(series.options.dataReferences).map(function (id) {
            return id === series.id ? undefined : all.find(function (s) { return s.id === id; });
        }).filter(Boolean);
    }

    function lineData(points) {
        let result = [];
        let previous = null;
        let broken = false;
        for (let p of points) {
            if (!Number.isFinite(p.value)) {
                broken = true;
                continue;
            }
            if (previous !== null && (broken || p.start > previous.end)) {
                // gap or missing value: break the line on an existing x value, so the axis pointer
                // only snaps to x values with data
                result.push([previous.end, null]);
            }
            result.push([p.end, p.value]);
            previous = p;
            broken = false;
        }
        return result;
    }

    /** Value of `reference` in the bucket ending at `t` (null if none). */
    function referenceValue(reference, t) {
        let index = findPoint(reference.points, t);
        return index < 0 ? null : reference.points[index].value;
    }

    /**
     * Scatter points [end, value, reference values...] (Live layout, e.g. for symbolSize functions);
     * the value is null where a referenced value is 0 / missing.
     */
    function scatterData(series, all) {
        let refs = references(series, all);
        return series.points.map(function (p) {
            let value = p.value;
            let point = [p.end, value];
            for (let reference of refs) {
                let referenced = referenceValue(reference, p.end);
                if (referenced === null || referenced === 0) {
                    value = null;
                }
                point.push(referenced);
            }
            point[1] = value;
            return point;
        });
    }

    /**
     * Chart option showEmpty: keep the chart visible without data. With showEmptyStartDate (YYYY-MM-DD,
     * station time, parsed by env.dayStartMs) only for periods ending after the start of that day.
     */
    function showEmpty(chartConfig, data, env) {
        if (!chartConfig || !boolOption(chartConfig.showEmpty, false)) {
            return false;
        }
        let startDate = chartConfig.showEmptyStartDate;
        if (startDate === undefined || startDate === null || String(startDate).trim() === "") {
            return true;
        }
        let startMs = env && env.dayStartMs ? env.dayStartMs(String(startDate).trim()) : NaN;
        let span = data ? (data.period_span || data.axis) : undefined;
        if (!Number.isFinite(startMs) || !span) {
            return true;
        }
        return span.end * 1000 > startMs;
    }

    /**
     * Series option showEmpty / showEmptyStartDate: keep a series without data visible.
     * A series without its own showEmpty inherits both options from the chart.
     */
    function seriesShowEmpty(seriesOptions, chartConfig, data, env) {
        let own = seriesOptions && seriesOptions.showEmpty !== undefined && seriesOptions.showEmpty !== null
            && seriesOptions.showEmpty !== "";
        return showEmpty(own ? seriesOptions : chartConfig, data, env);
    }

    /** True when the series has a plotted (non-null) value; scatter points nulled by references do not count. */
    function seriesHasData(series, all) {
        if (series.plotType === "scatter") {
            return scatterData(series, all).some(function (point) {
                return Number.isFinite(point[1]);
            });
        }
        return series.points.some(function (point) {
            return Number.isFinite(point.value);
        });
    }

    function hasData(prepared) {
        return prepared.some(function (series) {
            return !series.referenceOnly && seriesHasData(series, prepared);
        });
    }

    function barRenderer(series, env) {
        return function (params, api) {
            let value = api.value(2);
            if (value === null || value === undefined || Number.isNaN(value)) {
                return null;
            }
            let start = api.coord([api.value(0), value]);
            let end = api.coord([api.value(1), 0]);
            // adjacent bars touch; edges on whole pixels avoid anti-aliased seams between them
            let x = Math.round(Math.min(start[0], end[0]));
            let width = Math.max(Math.round(Math.max(start[0], end[0])) - x, 1);
            let y = Math.min(start[1], end[1]);
            let height = Math.abs(end[1] - start[1]);
            let opacity = api.value(3) === 1 ? PROVISIONAL_OPACITY : 1;
            // the last pixel column is semi-transparent: hints at a seam between adjacent bars without a gap
            let seam = width > 3 ? 1 : 0;
            let clip = function (rect) {
                return typeof env.clipRect === "function" ? env.clipRect(rect, params.coordSys) : rect;
            };
            let body = clip({x: x, y: y, width: width - seam, height: height});
            let edge = seam > 0 ? clip({x: x + width - seam, y: y, width: seam, height: height}) : null;
            let children = [];
            if (body) {
                children.push({type: "rect", shape: body, style: {fill: series.color, opacity: opacity}});
            }
            if (edge) {
                children.push({type: "rect", shape: edge, style: {fill: series.color, opacity: opacity * BAR_SEAM_OPACITY}});
            }
            if (children.length === 0) {
                return null;
            }
            return children.length === 1 ? children[0] : {type: "group", children: children};
        };
    }

    function tooltipHeaderRow(text) {
        return "<tr><td colspan=\"2\" style=\"font-size: x-small;\">" + escapeHtml(text) + "</td></tr>";
    }

    function tooltipValueRow(color, label, shown) {
        let marker = "<span style=\"display:inline-block;margin-right:4px;border-radius:10px;width:10px;height:10px;background-color:"
            + escapeHtml(color || "#999") + ";\"></span>";
        return "<tr style=\"font-size: small;\"><td>" + marker + escapeHtml(label)
            + "</td><td style=\"text-align: right; padding-left: 10px; font-weight: bold;\">" + escapeHtml(shown) + "</td></tr>";
    }

    /** Tooltip of a min/max mark point: time of the extreme, series and value. */
    function extremeTooltip(series, name, env, extreme) {
        let stat = extreme || (series && series.stats ? series.stats[name] : undefined);
        if (!stat || stat.ms === null || stat.ms === undefined) {
            return "";
        }
        let formatted = env.format(stat.value, series.decimals);
        let shown = formatted + env.unitString(formatted, series.unitLabel);
        let header = typeof env.formatDateTime === "function" ? env.formatDateTime(stat.ms) : String(stat.ms);
        let label = (series.baseLabel || series.label) + " (" + env.text(AGGREGATE_LABELS[name] || name) + ")";
        return "<table>" + tooltipHeaderRow(header) + tooltipValueRow(series.color, label, shown) + "</table>";
    }

    function comparableExtremes(series) {
        // Raw record extremes are not comparable with summed buckets or vector directions.
        return series.aggregateType !== "sum" && series.aggregateType !== "vecdir" && series.group !== "group_direction";
    }

    /**
     * Min/max mark points of a series: [{name, value, ms, x, id}].
     * Live (series.extremes): one pair per calendar day, extremes outside the axis are dropped.
     * Periods: the period extremes, clamped to a rolling axis (whole-day summaries may lie just outside).
     */
    function markerStats(series, axis) {
        let result = [];
        if (!comparableExtremes(series)) {
            return result;
        }
        let show = {max: boolOption(series.options.showMaxMarkPoint, false),
            min: boolOption(series.options.showMinMarkPoint, false)};
        if (Array.isArray(series.extremes)) {
            for (let extreme of series.extremes) {
                if (show[extreme.name] && Number.isFinite(extreme.value)
                    && (!axis || (extreme.ms > axis.startMs && extreme.ms <= axis.endMs))) {
                    result.push({name: extreme.name, value: extreme.value, ms: extreme.ms, x: extreme.ms,
                        id: extreme.name + "@" + extreme.ms});
                }
            }
            return result;
        }
        for (let name of ["max", "min"]) {
            let stat = series.stats[name];
            if (!show[name] || !stat || stat.ms === null || stat.ms === undefined || !Number.isFinite(stat.value)) {
                continue;
            }
            let x = axis ? Math.min(Math.max(stat.ms, axis.startMs), axis.endMs) : stat.ms;
            result.push({name: name, value: stat.value, ms: stat.ms, x: x, id: name});
        }
        return result;
    }

    /** Mark point name -> {name: "min"|"max", extreme} (Live names carry the time: "max@<ms>"). */
    function parseMarkerName(series, id) {
        let name = String(id).split("@")[0];
        if (name !== "min" && name !== "max") {
            return null;
        }
        let extreme = Array.isArray(series.extremes)
            ? series.extremes.find(function (e) { return e.name + "@" + e.ms === id; }) : undefined;
        return {name: name, extreme: extreme};
    }

    /** Server-side statistics as mark points / mark line (§6, E6). */
    function markers(series, env, axis) {
        let result = {};
        let format = function (value) { return env.format(value, series.decimals); };
        let comparable = comparableExtremes(series);
        let points = [];
        let maxEdge = null;   // "start" | "end" when the max label sits at that end of the time axis
        let maxValue = null;
        for (let stat of markerStats(series, axis)) {
            let tip = extremeTooltip(series, stat.name, env, stat);
            let label = {show: true, position: stat.name === "max" ? "top" : "bottom", formatter: format(stat.value)};
            if (axis && axis.endMs > axis.startMs) {
                // labels near either end of the time axis extend inwards instead of being clipped
                let fraction = (stat.x - axis.startMs) / (axis.endMs - axis.startMs);
                if (fraction > 1 - MARKER_EDGE_FRACTION) {
                    label.align = "right";
                } else if (fraction < MARKER_EDGE_FRACTION) {
                    label.align = "left";
                }
                if (stat.name === "max" && label.align) {
                    maxEdge = label.align === "right" ? "end" : "start";
                    maxValue = stat.value;
                }
            }
            points.push({
                coord: [stat.x, stat.value],
                name: stat.id,
                label: label,
                tooltip: {formatter: function () { return tip; }},
            });
        }
        if (points.length > 0) {
            // Hoverable labels; the item tooltip is used for showTip, the axis tooltip via markerHover.
            result.markPoint = {symbolSize: 0, emphasis: {disabled: true}, tooltip: {trigger: "item"}, data: points};
        }
        let avg = series.stats.avg;
        if (boolOption(series.options.showAvgMarkLine, false) && comparable && avg) {
            let label = format(avg.value) + env.unitString(format(avg.value), series.unitLabel);
            // the label sits above the line at its right end; it moves to the left end when the
            // max label (also above, aligned inwards) is at the right end and close to the line
            let position = "insideEndTop";
            if (maxEdge === "end") {
                let values = series.points.map(function (p) { return p.value; }).filter(Number.isFinite);
                let range = values.length > 0 ? Math.max.apply(null, values) - Math.min.apply(null, values) : 0;
                if (maxValue - avg.value <= range * AVG_LABEL_CLEARANCE) {
                    position = "insideStartTop";
                }
            }
            result.markLine = {
                silent: true,
                symbol: "none",
                data: [{yAxis: avg.value, name: "avg", label: {formatter: label, position: position}}],
            };
        }
        return result;
    }

    /** Legend suffix with the period total (sum series) or vector mean direction. */
    function statSuffix(series, env) {
        let stat = null;
        let symbol = "";
        if (series.aggregateType === "sum" && series.stats.sum) {
            stat = series.stats.sum;
            symbol = "\u03a3 ";
        } else if (series.group === "group_direction" && series.stats.vecdir) {
            stat = series.stats.vecdir;
            symbol = "\u00d8 ";
        }
        if (stat === null) {
            return "";
        }
        let decimals = series.group === "group_direction" ? 0 : series.decimals;
        let shown = env.format(stat.value, decimals);
        return " (" + symbol + shown + env.unitString(shown, stat.unitLabel) + ")";
    }

    function echartsSeries(series, all, env, z, axis) {
        let base = {
            id: series.id,
            name: series.label,
            yAxisIndex: series.yAxisIndex,
            z: z,
        };
        if (series.plotType === "bar") {
            return Object.assign(base, {
                type: "custom",
                renderItem: barRenderer(series, env),
                dimensions: ["start", "end", "value", "provisional", "center"],
                encode: {x: 4, y: 2},
                data: series.points.filter(function (p) { return Number.isFinite(p.value); }).map(function (p) {
                    return [p.start, p.end, p.value, p.provisional ? 1 : 0, (p.start + p.end) / 2];
                }),
                itemStyle: {color: series.color},
                clip: true,
            }, markers(series, env, axis));
        }
        let symbol = series.options.symbol || (series.plotType === "scatter" ? "circle" : "none");
        let result = Object.assign(base, {
            type: series.plotType === "scatter" ? "scatter" : "line",
            data: series.plotType === "scatter"
                ? scatterData(series, all).filter(function (point) { return Number.isFinite(point[1]); })
                : lineData(series.points),
            symbol: symbol,
            symbolKeepAspect: true,
            itemStyle: {color: series.color},
            clip: true,
        }, markers(series, env, axis));
        let symbolSize = series.options.symbolSize;
        if (symbolSize !== undefined && symbolSize !== "") {
            result.symbolSize = Number.isFinite(Number(symbolSize)) ? Number(symbolSize) : symbolFunction(symbolSize);
        } else if (series.plotType === "scatter") {
            result.symbolSize = 4;
        }
        if (result.type === "line") {
            result.showSymbol = symbol !== "none";
            result.connectNulls = false;
            result.lineStyle = {width: numberOption(series.options.lineWidth, 1), color: series.color};
        }
        return result;
    }

    function symbolFunction(source) {
        try {
            // same semantics as the former [LiveCharts] symbolSize (function expression)
            let fn = new Function("return " + source)();
            return typeof fn === "function" || Number.isFinite(fn) ? fn : 4;
        } catch (e) {
            return 4;
        }
    }

    function yAxes(prepared, env, chartOptions, axisRange, aligned) {
        let axes = [];
        for (let series of prepared) {
            let index = series.yAxisIndex;
            let axis = axes[index] || (axes[index] = {series: []});
            axis.series.push(series);
        }
        let result = [];
        for (let i = 0; i < axes.length; i++) {
            let axis = axes[i] || {series: []};
            let first = axis.series[0] || {options: {}, decimals: 1};
            let options = first.options;
            let decimals = first.decimals;
            let unit = first.unitLabel;
            let minInterval = numberOption(options.minInterval, undefined);
            let item = {
                name: Array.isArray(unit) && unit.length > 1 ? unit[1] : (unit || ""),
                type: "value",
                alignTicks: true,
                scale: true,
                interval: numberOption(options.interval, undefined),
                minInterval: minInterval,
                maxInterval: numberOption(options.maxInterval, undefined),
                splitNumber: numberOption(options.splitNumber, undefined),
                nameTextStyle: {fontWeight: "bold"},
                axisLabel: {
                    fontSize: fontSizeOption(env, options.labelFontSize, 11),
                    formatter: function (value) {
                        // aligned axes ignore minInterval: only its multiples are labelled
                        if (minInterval > 0) {
                            let steps = value / minInterval;
                            if (Math.abs(steps - Math.round(steps)) > 1e-9) {
                                return "";
                            }
                        }
                        let roundedInteger = Math.round(value);
                        if (Math.abs(value - roundedInteger) <= 1e-9) {
                            return env.format(roundedInteger, 0);
                        }
                        let scaled = value * Math.pow(10, decimals);
                        if (Math.abs(scaled - Math.round(scaled)) > 1e-9 && decimals > 0) {
                            return "";
                        }
                        return env.format(value, Math.max(decimals, 1));
                    },
                },
            };
            let group = first.group;
            if (group === "group_speed" || group === "group_distance" || group === "group_radiation" || group === "group_rain") {
                item.min = 0;
            }
            if (group === "group_percent") {
                item.min = 0;
                item.max = 100;
            }
            if (group === "group_direction") {
                item.min = 0;
                item.max = 360;
                item.minInterval = 90;
                item.maxInterval = 90;
            }
            let hasBars = axis.series.some(function (s) { return s.plotType === "bar"; });
            let allPositive = axis.series.every(function (s) {
                return s.points.every(function (p) { return p.value === null || p.value >= 0; });
            });
            if (hasBars && allPositive && item.min === undefined) {
                item.min = 0;   // bars grow from zero
            }
            let dataValues = [];
            let markerValues = [];
            for (let series of axis.series) {
                for (let point of series.points) {
                    if (Number.isFinite(point.value)) {
                        dataValues.push(point.value);
                    }
                }
                for (let stat of markerStats(series, axisRange)) {
                    markerValues.push(stat.value);
                }
            }
            if (dataValues.length > 0 && markerValues.length > 0) {
                let dataMin = Math.min.apply(null, dataValues);
                let dataMax = Math.max.apply(null, dataValues);
                let extentMin = Math.min(dataMin, Math.min.apply(null, markerValues));
                let extentMax = Math.max(dataMax, Math.max.apply(null, markerValues));
                let padding = Math.max((extentMax - extentMin) * 0.05, Math.pow(10, -decimals));
                if (item.min === undefined && extentMin < dataMin) {
                    item.min = extentMin - padding;
                }
                if (item.max === undefined && extentMax > dataMax) {
                    item.max = extentMax + padding;
                }
            }
            if (options.yAxisMin !== undefined && options.yAxisMin !== "") {
                item.min = numberOption(options.yAxisMin, item.min);
            }
            if (minInterval > 0 && item.min !== undefined) {
                // at least one labelled step above the minimum
                let top = Math.max.apply(null, dataValues.concat(markerValues, [-Infinity]));
                if (item.max === undefined && !(top >= item.min + minInterval)) {
                    item.max = item.min + minInterval;
                }
                if (i > 0 && Array.isArray(aligned)) {
                    aligned.push({index: i, min: item.min, top: top, minInterval: minInterval});
                }
            }
            result.push(item);
        }
        if (result.length === 0) {
            result.push({type: "value", scale: true});
        }
        return result;
    }

    /** Removes y axes whose series are all hidden as empty; later axes of `shown` move down. */
    function compactYAxes(drawn, shown) {
        let removed = [];
        for (let s of drawn) {
            let index = s.yAxisIndex;
            if (removed.indexOf(index) < 0 && !shown.some(function (v) { return v.yAxisIndex === index; })) {
                removed.push(index);
            }
        }
        if (removed.length === 0) {
            return;
        }
        for (let s of shown) {
            let index = s.yAxisIndex;
            s.yAxisIndex = index - removed.filter(function (r) { return r < index; }).length;
        }
    }

    function colorModifier(extent) {
        return Math.round(NIGHT_MODIFIER * Math.max(0, Math.min(1, extent))).toString(16).padStart(2, "0");
    }

    /** Day/night background (E2) from the sun events of the file; day and week views only. */
    function dayNightSeries(sunEvents, axis) {
        let areas = [];
        for (let i = 0; i + 1 < sunEvents.length; i++) {
            let from = sunEvents[i];
            let to = sunEvents[i + 1];
            areas.push([{
                xAxis: from[0] * 1000,
                itemStyle: {
                    color: {
                        type: "linear", x: 0, y: 0, x2: 1, y2: 0, global: false,
                        colorStops: [{offset: 0, color: BASE_COLOR + colorModifier(from[1])},
                            {offset: 1, color: BASE_COLOR + colorModifier(to[1])}],
                    },
                },
            }, {xAxis: to[0] * 1000}]);
        }
        return {
            id: DAY_NIGHT,
            name: DAY_NIGHT,
            type: "line",
            data: [[axis.startMs, null], [axis.endMs, null]],
            symbol: "none",
            silent: true,
            tooltip: {show: false},
            markArea: {silent: true, data: areas},
            z: 0,
        };
    }

    /**
     * Hover state of the min/max mark points. With tooltip.trigger "axis" ECharts always prefers the
     * axis tooltip, so the axis formatter shows the extreme while a mark point label is hovered.
     */
    function markerHover(prepared, env) {
        return {
            tip: null,
            enter: function (seriesIndex, name) {
                let series = prepared[seriesIndex];
                let marker = series ? parseMarkerName(series, name) : null;
                this.tip = marker ? extremeTooltip(series, marker.name, env, marker.extreme) || null : null;
                return this.tip !== null;
            },
            leave: function () {
                let hovered = this.tip !== null;
                this.tip = null;
                return hovered;
            },
        };
    }

    function formatValue(series, value, env) {
        let formatted = env.format(value, series.decimals);
        return formatted + env.unitString(formatted, series.unitLabel);
    }

    function tooltipFormatter(prepared, env, hover, all) {
        all = all || prepared;
        return function (params) {
            if (hover && hover.tip) {
                return hover.tip;
            }
            let list = Array.isArray(params) ? params : [params];
            if (list.length === 0) {
                return "";
            }
            let t = list[0].axisValue !== undefined ? list[0].axisValue : (list[0].value ? list[0].value[0] : undefined);
            if (t === undefined) {
                return "";
            }
            let html = "<table>";
            let lastHeader = null;
            let rows = 0;
            for (let series of prepared) {
                let index = findPoint(series.points, t);
                let point = index < 0 ? null : series.points[index];
                let refs = series.plotType === "scatter" ? references(series, all) : [];
                let refValues = point === null ? [] : refs.map(function (ref) { return referenceValue(ref, point.end); });
                let hiddenByReference = refValues.some(function (value) { return value === null || value === 0; });
                let showNone = boolOption(series.options.showTooltipValueNone, series.plotType === "bar");
                if ((point === null || point.value === null || hiddenByReference) && !showNone) {
                    continue;
                }
                if (point !== null) {
                    // archive records: the record time; aggregates: their interval
                    let header = series.resolution === "native" && typeof env.formatDateTime === "function"
                        ? env.formatDateTime(point.end)
                        : env.formatInterval(point.start, point.end, series.resolution);
                    if (header !== lastHeader) {
                        html += tooltipHeaderRow(header);
                        lastHeader = header;
                    }
                }
                let shown = "-";
                if (point !== null && point.value !== null && !hiddenByReference) {
                    // scatter with dataReferences: "<reference values> / <value>" like the Live label
                    shown = refValues.map(function (value, i) { return formatValue(refs[i], value, env) + " / "; }).join("")
                        + formatValue(series, point.value, env);
                    if (point.provisional) {
                        shown += " (" + env.text("provisional") + ")";
                    }
                }
                html += tooltipValueRow(series.color, series.label, shown);
                rows++;
            }
            return rows > 0 ? html + "</table>" : "";
        };
    }

    /**
     * Complete ECharts option for one chart.
     * ctx = {view, data, chartConfig, env, legendSelected, toolbox (default true)}
     */
    /**
     * Live: a chart with bars ends at the end of the running (provisional) bar interval, so it is shown
     * completely; the window length stays unchanged.
     */
    function liveBarAxis(axis, prepared) {
        let barEnd = -Infinity;
        for (let s of prepared) {
            if (s.plotType !== "bar") {
                continue;
            }
            for (let p of s.points) {
                if (p.end > barEnd) {
                    barEnd = p.end;
                }
            }
        }
        if (!(barEnd > axis.endMs)) {
            return axis;
        }
        return {startMs: barEnd - (axis.endMs - axis.startMs), endMs: barEnd};
    }

    function buildOption(ctx) {
        let env = ctx.env;
        let data = ctx.data;
        let chartOptions = effectiveChart(ctx.chartConfig, ctx.view);
        let all = prepareSeries(chartOptions, data, ctx.view, env);
        let drawn = all.filter(function (s) { return !s.referenceOnly; });
        // series without plotted values in the loaded period / live window are hidden (option showEmpty)
        for (let s of drawn) {
            s.empty = !seriesHasData(s, all) && !seriesShowEmpty(s.options, chartOptions, data, env);
        }
        let prepared = drawn.filter(function (s) { return !s.empty; });
        compactYAxes(drawn, prepared);
        let hover = markerHover(prepared, env);
        let aligned = [];
        let axisSpan = data.axis || data.period_span;
        let axis = {startMs: axisSpan.start * 1000, endMs: axisSpan.end * 1000};
        if (ctx.view === "live") {
            axis = liveBarAxis(axis, prepared);
        }
        let series = [];
        let z = prepared.length + 1;
        let suffixes = {};
        let legend = [];
        for (let s of prepared) {
            series.push(echartsSeries(s, all, env, z--, axis));
            suffixes[s.label] = statSuffix(s, env);
            let item = {name: s.label};
            let symbol = s.options.symbol;
            if (symbol !== undefined && symbol !== "none") {
                item.icon = symbol;
            }
            legend.push(item);
        }
        let sunEvents = Array.isArray(data.sun_events) ? data.sun_events : [];
        if ((ctx.view === "live" || ctx.view === "day" || ctx.view === "week") && sunEvents.length > 1) {
            series.push(dayNightSeries(sunEvents, axis));
        }
        let option = {
            animation: boolOption(chartOptions.animation, true),
            textStyle: {fontSize: fontSizeOption(env, chartOptions.fontSize, 10)},
            backgroundColor: BACKGROUND_COLOR,
            color: prepared.map(function (s) { return s.color; }),
            toolbox: {
                show: ctx.toolbox !== false,
                top: 10,
                feature: {
                    dataZoom: {
                        yAxisIndex: "none",
                    },
                },
            },
            legend: {
                type: "plain",
                top: 10,
                data: legend,
                formatter: function (name) { return name + (suffixes[name] || ""); },
            },
            // small margins; the plot area shrinks just enough to fit the axis labels and names
            grid: {
                left: 10,
                right: 10,
                top: 40,
                bottom: ctx.view === "live" ? LIVE_GRID_BOTTOM : 10,   // Live: room for the update timestamp
                outerBoundsMode: "same",
                outerBoundsContain: "all",
            },
            tooltip: {
                trigger: "axis",
                axisPointer: {type: "line", snap: true},
                show: true,
                confine: true,
                formatter: tooltipFormatter(prepared, env, hover, all),
            },
            xAxis: {
                type: "time",
                min: axis.startMs,
                max: axis.endMs,
                minInterval: ctx.view === "live" ? (axis.endMs - axis.startMs) / 8 : X_MIN_INTERVAL[ctx.view],
                axisLine: {show: false},
                axisTick: {show: false},
                splitLine: {show: true},
                axisLabel: {
                    hideOverlap: true,
                    formatter: env.axisLabel,
                    rich: {day: {fontSize: fontSizeOption(env, undefined, 10), fontWeight: "bold"}},
                },
            },
            yAxis: yAxes(prepared, env, chartOptions, axis, aligned),
            series: series,
        };
        if (ctx.legendSelected) {
            option.legend.selected = ctx.legendSelected;
        }
        return {option: option, series: all, hover: hover, alignedAxes: aligned};
    }

    // label steps of an aligned axis that keep multiples of minInterval on ticks
    const ALIGNED_STEP_FACTORS = [0.2, 0.25, 0.5];
    const ALIGNED_STEP_MANTISSAS = [1, 2, 3, 4, 5];

    /** Maximum of an aligned axis with `segments` tick segments: min + segments * step, the smallest
     *  step (fraction or integer multiple of minInterval) covering the data and at least one minInterval. */
    function alignedAxisMax(entry, segments) {
        let need = Math.max(entry.top - entry.min, entry.minInterval);
        let factors = ALIGNED_STEP_FACTORS.slice();
        for (let scale = 1; factors.length < 100; scale *= 10) {
            ALIGNED_STEP_MANTISSAS.forEach(function (m) { factors.push(m * scale); });
        }
        for (let factor of factors) {
            let step = factor * entry.minInterval;
            if (step * segments >= need - 1e-9) {
                return Math.round((entry.min + step * segments) * 1e9) / 1e9;
            }
        }
        return entry.min + need;
    }

    /** Tick segments of the first axis in units of its regular interval: a fixed min/max off the
     *  regular grid (e.g. expanded for a marker) adds a partial segment, as ECharts aligns. */
    function alignedSegments(ticks) {
        if (ticks.length < 2) {
            return 0;
        }
        let interval = 0;
        for (let i = 1; i < ticks.length; i++) {
            interval = Math.max(interval, ticks[i] - ticks[i - 1]);
        }
        return interval > 0 ? (ticks[ticks.length - 1] - ticks[0]) / interval : 0;
    }

    /** Second render pass: fits the maximum of aligned axes with minInterval to the tick segments
     *  of the first y axis (known only after rendering). Uses the chart model, no DOM. */
    function alignAxes(chart, built) {
        if (!built.alignedAxes || built.alignedAxes.length === 0 || typeof chart.getModel !== "function") {
            return;
        }
        let base = chart.getModel().getComponent("yAxis", 0);
        let ticks = base && base.axis ? base.axis.scale.getTicks().map(function (t) { return t.value; }) : [];
        let segments = alignedSegments(ticks);
        if (!(segments > 0)) {
            return;
        }
        let yAxis = built.option.yAxis.map(function () { return {}; });
        for (let entry of built.alignedAxes) {
            yAxis[entry.index] = {max: alignedAxisMax(entry, segments)};
        }
        chart.setOption({yAxis: yAxis});
    }

    return {
        BACKGROUND_COLOR: BACKGROUND_COLOR,
        DAY_NIGHT: DAY_NIGHT,
        boolOption: boolOption,
        numberOption: numberOption,
        escapeHtml: escapeHtml,
        findPoint: findPoint,
        convertStats: convertStats,
        chartShown: chartShown,
        effectiveChart: effectiveChart,
        prepareSeries: prepareSeries,
        hasData: hasData,
        seriesHasData: seriesHasData,
        showEmpty: showEmpty,
        seriesShowEmpty: seriesShowEmpty,
        lineData: lineData,
        scatterData: scatterData,
        barRenderer: barRenderer,
        markers: markers,
        markerStats: markerStats,
        extremeTooltip: extremeTooltip,
        markerHover: markerHover,
        statSuffix: statSuffix,
        yAxes: yAxes,
        alignedAxisMax: alignedAxisMax,
        alignedSegments: alignedSegments,
        alignAxes: alignAxes,
        dayNightSeries: dayNightSeries,
        tooltipFormatter: tooltipFormatter,
        buildOption: buildOption,
    };
}));
