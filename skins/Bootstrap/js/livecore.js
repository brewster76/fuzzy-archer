/*
 * Live view data: rolling window of native archive records (weewxData.live, database units) extended by
 * MQTT values, and conversion into period-like data for PeriodChartCore.buildOption
 * (docs/historic-data-contract.md, section 8.1). No DOM access, testable with node.
 *
 * Times in the state are epoch seconds, like the period files.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.LiveCore = factory();
    }
}(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    const SUM_TYPES = ["rain", "hail", "ET", "lightning_strike_count", "lightning_noise_count",
        "lightning_disturber_count"];
    const WIND_TYPES = ["wind", "windDir", "windSpeed"];

    function resolutionSeconds(resolution) {
        let match = /^PT(?:(\d+)H)?(?:(\d+)M)?$/.exec(String(resolution || ""));
        if (!match || (!match[1] && !match[2])) {
            return null;
        }
        return (Number(match[1] || 0) * 60 + Number(match[2] || 0)) * 60;
    }

    /** Live series configs: [{chartId, seriesId, options, view}] of the charts shown in the Live view. */
    function liveSeries(chartsConfig) {
        let result = [];
        if (!chartsConfig || !chartsConfig.charts) {
            return result;
        }
        for (let chartId of chartsConfig.order || Object.keys(chartsConfig.charts)) {
            let chart = chartsConfig.charts[chartId];
            let chartView = chart && chart.views ? chart.views.live : undefined;
            if (!chart || (chartView && String(chartView.show).toLowerCase() === "false")) {
                continue;
            }
            for (let seriesId of Object.keys(chart.series || {})) {
                let options = chart.series[seriesId];
                let view = options.views ? options.views.live : undefined;
                if (view) {
                    result.push({chartId: chartId, seriesId: seriesId, options: options, view: view});
                }
            }
        }
        return result;
    }

    /** How MQTT values of one archive interval are combined into the provisional record. */
    function bucketAggregation(dataType, series) {
        if (dataType === "windGust") {
            return "max";
        }
        if (dataType === "windDir") {
            return "vecdir";
        }
        let summed = SUM_TYPES.indexOf(dataType) >= 0 || (series || []).some(function (s) {
            return s.view.data_type === dataType && s.view.aggregate_type === "sum";
        });
        return summed ? "sum" : "avg";
    }

    /**
     * State of the Live view.
     * live = weewxData.live; options = {archiveInterval (s), timespan (s), chartsConfig}
     */
    function createState(live, options) {
        let series = liveSeries(options.chartsConfig);
        let state = {
            archiveInterval: Number(options.archiveInterval) || 300,
            timespan: Number(options.timespan) || 86400,
            serverEnd: live && live.axis ? live.axis.end : 0,
            dataEnd: live && live.axis ? live.axis.end : 0,
            lastValue: null,
            sunEvents: live && Array.isArray(live.sun_events) ? live.sun_events : [],
            series: series,
            obs: {},
        };
        let observations = live && live.observations ? live.observations : {};
        for (let key of Object.keys(observations)) {
            let o = observations[key];
            state.obs[key] = {
                key: key,
                dataType: o.data_type,
                binding: o.data_binding,
                unit: o.unit,
                group: o.group,
                points: (o.points || []).map(function (p) { return [p[0], p[1], p[2]]; }),
                serverEnd: state.serverEnd,
                extremeTypes: Array.isArray(o.extreme_types) ? o.extreme_types : [],
                extremes: (o.extremes || []).map(function (e) { return Object.assign({}, e); }),
                aggregation: bucketAggregation(o.data_type, series),
                bucket: null,
            };
        }
        return state;
    }

    /** Observation of the same binding with another data type (windDir <-> windSpeed). */
    function sibling(state, obs, dataType) {
        return state.obs[obs.binding + "/" + dataType];
    }

    function bucketValue(bucket, aggregation) {
        if (aggregation === "max") {
            return bucket.max;
        }
        if (aggregation === "sum") {
            return bucket.sum;
        }
        if (aggregation === "vecdir") {
            if (Math.abs(bucket.x) < 1e-9 && Math.abs(bucket.y) < 1e-9) {
                return bucket.last;   // calm: keep the last direction like WeeWX's accumulator
            }
            let direction = Math.atan2(bucket.x, bucket.y) * 180 / Math.PI;
            return direction < 0 ? direction + 360 : direction;
        }
        return bucket.count > 0 ? bucket.sum / bucket.count : null;
    }

    /**
     * Adds one MQTT value (database unit) at `ts` (s). The value goes into the provisional record of its
     * archive interval; values of intervals already covered by the server are ignored.
     * opts = {weight (wind speed for windDir), dayBounds(ts) -> [start, end] of the local day}
     */
    function addValue(state, key, ts, value, opts) {
        let obs = state.obs[key];
        opts = opts || {};
        if (!obs || !Number.isFinite(value) || !Number.isFinite(ts)) {
            return false;
        }
        let ai = state.archiveInterval;
        let end = Math.ceil(ts / ai) * ai;
        if (end <= obs.serverEnd) {
            return false;
        }
        if (obs.bucket === null || obs.bucket.end !== end) {
            obs.bucket = {end: end, sum: 0, count: 0, max: -Infinity, x: 0, y: 0, last: null};
        }
        let bucket = obs.bucket;
        bucket.sum += value;
        bucket.count++;
        bucket.max = Math.max(bucket.max, value);
        if (obs.dataType === "windDir") {
            let weight = Number.isFinite(opts.weight) ? opts.weight : 1;
            if (weight > 0) {
                bucket.x += Math.sin(value * Math.PI / 180) * weight;
                bucket.y += Math.cos(value * Math.PI / 180) * weight;
            }
            bucket.last = value;
        }
        let point = [end - ai, end, bucketValue(bucket, obs.aggregation)];
        let last = obs.points[obs.points.length - 1];
        if (last && last[1] === end) {
            obs.points[obs.points.length - 1] = point;
        } else {
            obs.points.push(point);
        }
        updateExtremes(obs, ts, value, opts.dayBounds);
        state.dataEnd = Math.max(state.dataEnd, end);
        state.lastValue = state.lastValue === null ? ts : Math.max(state.lastValue, ts);
        return true;
    }

    function updateExtremes(obs, ts, value, dayBounds) {
        if (obs.extremeTypes.length === 0) {
            return;
        }
        let day = obs.extremes.find(function (e) { return ts > e.start && ts <= e.end; });
        if (!day) {
            if (typeof dayBounds !== "function") {
                return;
            }
            let bounds = dayBounds(ts);
            day = {start: bounds[0], end: bounds[1], min: null, max: null};
            obs.extremes.push(day);
        }
        if (obs.extremeTypes.indexOf("min") >= 0 && (day.min === null || value < day.min[0])) {
            day.min = [value, ts];
        }
        if (obs.extremeTypes.indexOf("max") >= 0 && (day.max === null || value > day.max[0])) {
            day.max = [value, ts];
        }
    }

    /** Rolling axis {start, end} (s): ends at the newest data or now, whichever is later. */
    function axis(state, nowMs) {
        let end = Math.max(state.serverEnd, state.lastValue || 0, Math.floor((nowMs || 0) / 1000));
        return {start: end - state.timespan, end: end};
    }

    /** Drops records and day extremes that left the rolling window. */
    function prune(state, nowMs) {
        let start = axis(state, nowMs).start;
        for (let key of Object.keys(state.obs)) {
            let obs = state.obs[key];
            let index = 0;
            while (index < obs.points.length && obs.points[index][1] <= start) {
                index++;
            }
            if (index > 0) {
                obs.points.splice(0, index);
            }
            obs.extremes = obs.extremes.filter(function (e) { return e.end > start; });
        }
    }

    /** Records ending inside the window, including the provisional record of the running interval. */
    function inWindow(points, range) {
        return points.filter(function (p) { return p[1] > range.start; });
    }

    /** Wind vector records [[start, end, speed, direction]] matched by record end. */
    function windRecords(state, obs, range) {
        let speedObs = obs.dataType === "windSpeed" ? obs : sibling(state, obs, "windSpeed");
        let dirObs = obs.dataType === "windDir" ? obs : sibling(state, obs, "windDir");
        if (!speedObs || !dirObs) {
            return [];
        }
        let directions = {};
        for (let p of inWindow(dirObs.points, range)) {
            directions[p[1]] = p[2];
        }
        return inWindow(speedObs.points, range).map(function (p) {
            let direction = directions[p[1]];
            return [p[0], p[1], p[2], direction === undefined ? null : direction];
        });
    }

    function vector(records) {
        let x = 0;
        let y = 0;
        let seconds = 0;
        for (let r of records) {
            if (!Number.isFinite(r[2])) {
                continue;
            }
            let duration = r[1] - r[0];
            seconds += duration;
            if (Number.isFinite(r[3])) {
                x += Math.sin(r[3] * Math.PI / 180) * r[2] * duration;
                y += Math.cos(r[3] * Math.PI / 180) * r[2] * duration;
            }
        }
        if (seconds === 0) {
            return {vecavg: null, vecdir: null};
        }
        let direction = null;
        if (Math.abs(x) > 1e-9 || Math.abs(y) > 1e-9) {
            direction = Math.atan2(x, y) * 180 / Math.PI;
            direction = direction < 0 ? direction + 360 : direction;
        }
        return {vecavg: Math.sqrt(x * x + y * y) / seconds, vecdir: direction};
    }

    /** Aggregate of plain records [[start, end, value]] (WeeWX semantics: avg = mean of the records). */
    function aggregateValues(points, aggregateType) {
        let values = points.filter(function (p) { return Number.isFinite(p[2]); });
        if (aggregateType === "count") {
            return values.length;
        }
        if (values.length === 0) {
            return null;
        }
        switch (aggregateType) {
        case "sum":
            return values.reduce(function (a, p) { return a + p[2]; }, 0);
        case "min":
            return Math.min.apply(null, values.map(function (p) { return p[2]; }));
        case "max":
            return Math.max.apply(null, values.map(function (p) { return p[2]; }));
        case "first":
            return values[0][2];
        case "last":
            return values[values.length - 1][2];
        default:
            return values.reduce(function (a, p) { return a + p[2]; }, 0) / values.length;
        }
    }

    function extremeOf(points, name) {
        let best = null;
        for (let p of points) {
            if (Number.isFinite(p[2]) && (best === null || (name === "min" ? p[2] < best[0] : p[2] > best[0]))) {
                best = [p[2], p[1]];
            }
        }
        return best;
    }

    /**
     * Bucket end (s) of the wall-clock grid of `length` seconds containing instant `t` (bucket (a, b]).
     * offsetSeconds(t) = UTC offset of the station time zone at t.
     */
    function bucketEnd(t, length, offsetSeconds) {
        let offset = typeof offsetSeconds === "function" ? offsetSeconds(t) : 0;
        return Math.ceil((t + offset) / length) * length - offset;
    }

    function unitOf(obs, aggregateType, unitInfo) {
        if (aggregateType === "count") {
            return ["count", "group_count"];
        }
        if (aggregateType === "vecdir") {
            return ["degree_compass", "group_direction"];
        }
        if (aggregateType === "vecavg" && unitInfo.speed) {
            return [unitInfo.speed.unit, unitInfo.speed.group];
        }
        return [obs.unit, obs.group];
    }

    function speedObsOf(state, view) {
        return state.obs[view.data_binding + "/windSpeed"];
    }

    /** Points of one Live series view (period file layout). */
    function seriesPoints(state, view, range, offsetSeconds) {
        let isWind = view.data_type === "wind";
        let obs = isWind ? speedObsOf(state, view) : state.obs[view.observation];
        if (!obs) {
            return null;
        }
        let speed = speedObsOf(state, view);
        let unit = unitOf(obs, view.aggregate_type, {speed: speed});
        let length = resolutionSeconds(view.resolution);
        if (view.resolution === "native" || length === null) {
            // the provisional record is drawn at the newest value / now instead of its future end
            return {unit: unit[0], group: unit[1], points: inWindow(obs.points, range).map(function (p) {
                return [Math.min(p[0], range.end), Math.min(p[1], range.end), p[2]];
            })};
        }
        let vectorType = view.aggregate_type === "vecavg" || view.aggregate_type === "vecdir";
        let records = vectorType ? windRecords(state, obs, range) : inWindow(obs.points, range);
        let buckets = [];
        let current = null;
        for (let r of records) {
            let end = bucketEnd(r[1], length, offsetSeconds);
            if (current === null || current.end !== end) {
                current = {end: end, records: []};
                buckets.push(current);
            }
            current.records.push(r);
        }
        let points = [];
        for (let bucket of buckets) {
            let value = vectorType ? vector(bucket.records)[view.aggregate_type]
                : aggregateValues(bucket.records, view.aggregate_type);
            let start = bucket.end - length;
            let point = [start, bucket.end, value];
            if (bucket.end > state.dataEnd) {
                point.push(1);
            }
            points.push(point);
        }
        return {unit: unit[0], group: unit[1], points: points};
    }

    /** Statistics of one observation over the window, like the period files (stats / stat_units). */
    function observationStats(state, key, statistics, range) {
        let dataType = key.split("/").pop();
        let binding = key.slice(0, key.length - dataType.length - 1);
        let obs = state.obs[key];
        let isWind = WIND_TYPES.indexOf(dataType) >= 0;
        let speed = state.obs[binding + "/windSpeed"];
        if (!obs && dataType === "wind") {
            obs = speed;
        }
        if (!obs) {
            return null;
        }
        let points = inWindow(obs.points, range);
        let result = {unit: obs.unit, group: obs.group, stats: {}, stat_units: {}};
        let vectors = null;
        for (let name of statistics) {
            if (name === "vecavg" || name === "vecdir") {
                if (!isWind) {
                    continue;
                }
                vectors = vectors || vector(windRecords(state, obs, range));
                result.stats[name] = vectors[name];
                let unit = name === "vecdir" ? ["degree_compass", "group_direction"]
                    : (speed ? [speed.unit, speed.group] : [obs.unit, obs.group]);
                if (unit[0] !== obs.unit || unit[1] !== obs.group) {
                    result.stat_units[name] = unit;
                }
            } else if (name === "min" || name === "max") {
                result.stats[name] = extremeOf(points, name);
            } else {
                result.stats[name] = aggregateValues(points, name);
            }
        }
        if (obs.extremeTypes.length > 0) {
            result.extremes = obs.extremes;
        }
        return result;
    }

    /**
     * Period-like data for PeriodChartCore.buildOption(view "live").
     * env = {offsetSeconds(t) -> UTC offset of the station time zone}
     */
    function buildViewData(state, nowMs, env) {
        let range = axis(state, nowMs);
        let offsetSeconds = env && env.offsetSeconds;
        let data = {axis: range, series: {}, observations: {}, sun_events: state.sunEvents};
        let statistics = {};
        for (let s of state.series) {
            let view = s.view;
            if (!(view.key in data.series)) {
                let built = seriesPoints(state, view, range, offsetSeconds);
                if (built !== null) {
                    data.series[view.key] = built;
                }
            }
            let names = statistics[view.observation] || (statistics[view.observation] = []);
            for (let name of view.statistics || []) {
                if (names.indexOf(name) < 0) {
                    names.push(name);
                }
            }
        }
        for (let key of Object.keys(statistics)) {
            let stats = observationStats(state, key, statistics[key], range);
            if (stats !== null) {
                data.observations[key] = stats;
            }
        }
        return data;
    }

    /** Observations that take MQTT values: key -> {payloadKey, convertFunction, targetUnit}. */
    function payloadSources(state, gauges) {
        let result = {};
        for (let key of Object.keys(state.obs)) {
            let obs = state.obs[key];
            let match = state.series.find(function (s) {
                return s.view.observation === key && s.options.payload_key !== undefined && s.options.payload_key !== "";
            });
            if (match) {
                result[key] = {payloadKey: match.options.payload_key, convertFunction: match.options.convertFunction,
                    targetUnit: match.view.target_unit || match.options.target_unit};
                continue;
            }
            let gauge = gauges ? gauges[obs.dataType] : undefined;
            if (gauge && gauge.payload_key && (obs.binding === (gauge.data_binding || obs.binding))) {
                result[key] = {payloadKey: gauge.payload_key, convertFunction: gauge.convertFunction,
                    targetUnit: gauge.target_unit};
            }
        }
        return result;
    }

    return {
        SUM_TYPES: SUM_TYPES,
        resolutionSeconds: resolutionSeconds,
        liveSeries: liveSeries,
        bucketAggregation: bucketAggregation,
        createState: createState,
        addValue: addValue,
        axis: axis,
        prune: prune,
        bucketEnd: bucketEnd,
        aggregateValues: aggregateValues,
        vector: vector,
        seriesPoints: seriesPoints,
        observationStats: observationStats,
        buildViewData: buildViewData,
        payloadSources: payloadSources,
    };
}));
