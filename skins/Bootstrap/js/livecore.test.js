"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const lc = require(path.join(__dirname, "..", "..", "skins", "Bootstrap", "js", "livecore.js"));
const cc = require(path.join(__dirname, "..", "..", "skins", "Bootstrap", "js", "periodchartcore.js"));

function view(binding, dataType, aggregate, resolution, extra) {
    let agg = resolution === "native" ? "none" : aggregate;
    return Object.assign({key: [binding, dataType, agg, resolution].join("/"), observation: binding + "/" + dataType,
        data_binding: binding, data_type: dataType, aggregate_type: agg, resolution: resolution,
        statistics: [], show: true}, extra || {});
}

const chartsConfig = {
    order: ["temp", "rain", "wind", "hidden"],
    charts: {
        temp: {views: {live: {show: true}}, series: {outTemp: {payload_key: "outTemp_F", showMaxMarkPoint: "true",
            views: {live: view("wx", "outTemp", null, "native", {statistics: ["min", "max", "avg"]})}}}},
        rain: {views: {live: {show: true}}, series: {rain: {payload_key: "rain_in", plotType: "bar",
            views: {live: view("wx", "rain", "sum", "PT30M", {statistics: ["sum"]})}}}},
        wind: {views: {live: {show: true}}, series: {
            windSpeed: {payload_key: "windSpeed_mph", views: {live: view("wx", "windSpeed", null, "native")}},
            windDir: {payload_key: "windDir", views: {live: view("wx", "wind", "vecdir", "PT1H", {statistics: ["vecdir"]})}}}},
        hidden: {views: {live: {show: false}}, series: {outHumidity: {views: {live: view("wx", "outHumidity", null, "native")}}}},
    },
};

function live() {
    return {
        axis: {start: 0, end: 3600}, generated: 3600,
        observations: {
            "wx/outTemp": {data_binding: "wx", data_type: "outTemp", unit: "degree_F", group: "group_temperature",
                points: [[2700, 3000, 50], [3000, 3300, 55], [3300, 3600, 52]], extreme_types: ["max"],
                extremes: [{start: -3600, end: 82800, min: null, max: [55, 3300]}]},
            "wx/rain": {data_binding: "wx", data_type: "rain", unit: "inch", group: "group_rain",
                points: [[1500, 1800, 0.1], [1800, 2100, 0.2], [3300, 3600, 0.3]], extreme_types: [], extremes: []},
            "wx/windSpeed": {data_binding: "wx", data_type: "windSpeed", unit: "mile_per_hour", group: "group_speed",
                points: [[3000, 3300, 10], [3300, 3600, 10]], extreme_types: [], extremes: []},
            "wx/windDir": {data_binding: "wx", data_type: "windDir", unit: "degree_compass", group: "group_direction",
                points: [[3000, 3300, 80], [3300, 3600, 100]], extreme_types: [], extremes: []},
        },
        sun_events: [[0, 1, "start"], [3600, 0, "end"]],
    };
}

function state() {
    return lc.createState(live(), {archiveInterval: 300, timespan: 3600, chartsConfig: chartsConfig});
}

test("live series skip hidden charts; bucket aggregation per observation", () => {
    assert.deepStrictEqual(lc.liveSeries(chartsConfig).map((s) => s.seriesId), ["outTemp", "rain", "windSpeed", "windDir"]);
    const s = state();
    assert.strictEqual(s.obs["wx/rain"].aggregation, "sum");
    assert.strictEqual(s.obs["wx/windDir"].aggregation, "vecdir");
    assert.strictEqual(s.obs["wx/outTemp"].aggregation, "avg");
    assert.strictEqual(lc.bucketAggregation("windGust", []), "max");
    assert.strictEqual(lc.resolutionSeconds("PT1H30M"), 5400);
    assert.strictEqual(lc.resolutionSeconds("native"), null);
});

test("MQTT values build the provisional archive record and update today's extremes", () => {
    const s = state();
    assert.strictEqual(lc.addValue(s, "wx/outTemp", 3500, 99), false, "covered by the server");
    assert.ok(lc.addValue(s, "wx/outTemp", 3610, 56));
    assert.ok(lc.addValue(s, "wx/outTemp", 3620, 58));
    assert.deepStrictEqual(s.obs["wx/outTemp"].points.slice(-1), [[3600, 3900, 57]]);
    assert.deepStrictEqual(s.obs["wx/outTemp"].extremes[0].max, [58, 3620]);
    lc.addValue(s, "wx/rain", 3610, 0.01);
    lc.addValue(s, "wx/rain", 3620, 0.02);
    assert.ok(Math.abs(s.obs["wx/rain"].points.slice(-1)[0][2] - 0.03) < 1e-12);
    lc.addValue(s, "wx/windDir", 3610, 350, {weight: 1});
    lc.addValue(s, "wx/windDir", 3620, 10, {weight: 1});
    assert.ok(Math.abs(s.obs["wx/windDir"].points.slice(-1)[0][2]) < 1e-9 || Math.abs(s.obs["wx/windDir"].points.slice(-1)[0][2] - 360) < 1e-9);
    lc.addValue(s, "wx/outTemp", 3600 + 86400, 40, {dayBounds: () => [82800, 169200]});
    assert.strictEqual(s.obs["wx/outTemp"].extremes.length, 2);
    assert.strictEqual(lc.axis(s, 0).end, 3600 + 86400);
    lc.prune(s, 0);
    assert.deepStrictEqual(s.obs["wx/outTemp"].points.map((p) => p[1]), [3600 + 86400]);
    assert.deepStrictEqual(s.obs["wx/outTemp"].extremes.map((e) => e.start), [82800]);
});

test("view data: native clipped, aggregates on the wall-clock grid, provisional buckets, stats", () => {
    const s = state();
    lc.addValue(s, "wx/rain", 3700, 0.05);
    const data = lc.buildViewData(s, 3700 * 1000, {offsetSeconds: () => 0});
    assert.deepStrictEqual(data.axis, {start: 100, end: 3700});
    assert.deepStrictEqual(data.series["wx/outTemp/none/native"].points.map((p) => p[2]), [50, 55, 52]);
    const rain = data.series["wx/rain/sum/PT30M"].points;
    assert.deepStrictEqual(rain.map((p) => p.slice(0, 2)), [[0, 1800], [1800, 3600], [3600, 5400]]);
    assert.ok(Math.abs(rain[1][2] - 0.5) < 1e-12);
    assert.strictEqual(rain[2][3], 1, "running bucket");
    assert.strictEqual(rain[0][3], undefined);
    const dir = data.series["wx/wind/vecdir/PT1H"];
    assert.strictEqual(dir.unit, "degree_compass");
    assert.ok(Math.abs(dir.points[0][2] - 90) < 1e-9);
    const temp = data.observations["wx/outTemp"];
    assert.deepStrictEqual(temp.stats.max, [55, 3300]);
    assert.strictEqual(temp.extremes.length, 1);
    assert.ok(Math.abs(data.observations["wx/wind"].stats.vecdir - 90) < 1e-9);
    assert.deepStrictEqual(data.observations["wx/wind"].stat_units.vecdir, ["degree_compass", "group_direction"]);
    assert.strictEqual(lc.bucketEnd(3700, 1800, () => 3600), 5400);
});

test("view data: buckets and native records with MQTT values stay provisional", () => {
    const s = state();
    lc.addValue(s, "wx/rain", 5350, 0.05);   // archive interval (5100, 5400] = last of the bucket (3600, 5400]
    lc.addValue(s, "wx/outTemp", 3610, 56);
    const data = lc.buildViewData(s, 5350 * 1000, {offsetSeconds: () => 0});
    const rain = data.series["wx/rain/sum/PT30M"].points;
    assert.deepStrictEqual(rain.slice(-1)[0].slice(0, 2), [3600, 5400]);
    assert.strictEqual(rain.slice(-1)[0][3], 1);
    const temp = data.series["wx/outTemp/none/native"].points;
    assert.strictEqual(temp.slice(-1)[0][3], 1, "MQTT record");
    assert.strictEqual(temp[temp.length - 2][3], undefined, "server record");
});

test("payload sources: series payload_key before the gauge's, all others detected automatically", () => {
    const s = state();
    const gauges = {
        windDir: {observation: "wx/windDir", payload_key: "windDir"},
        outTemp: {observation: "wx/outTemp", payload_key: "outTemp_F"},
        wind_radar: {enabled: "true"},
    };
    const sources = lc.payloadSources(s, gauges);
    assert.strictEqual(sources["wx/outTemp"].payloadKey, "outTemp_F");
    assert.strictEqual(sources["wx/windSpeed"].payloadKey, "windSpeed_mph");
    assert.strictEqual(sources["wx/windDir"].payloadKey, "windDir");
    assert.deepStrictEqual(lc.payloadSources(s, {})["wx/windDir"], {auto: true});
    assert.deepStrictEqual(lc.payloadConflicts(s, gauges), []);
    const conflicts = lc.payloadConflicts(s, {outTemp: {observation: "wx/outTemp", payload_key: "outTemp_C"}});
    assert.strictEqual(conflicts.length, 1);
    assert.match(conflicts[0], /wx\/outTemp/);
    assert.match(conflicts[0], /using the one of \[Charts\] \[\[temp\]\] \[\[\[outTemp\]\]\]/);
});

const unitEnv = {
    canConvert: (from, to) => ["degree_C_To_degree_F", "km_per_hour_To_mile_per_hour", "mbar_To_inHg"].indexOf(from + "_To_" + to) >= 0,
    convert: (v, from, to) => from === "degree_C" && to === "degree_F" ? v * 1.8 + 32 : (from === "km_per_hour" ? v / 1.609344 : v),
    sourceUnits: {group_temperature: "degree_F", group_direction: "degree_compass", group_speed: "mile_per_hour", group_rain: "inch"},
    targetUnit: (g) => ({group_temperature: "degree_C"})[g],
    compile: (text) => new Function("return " + text)(),
};

test("payload keys of weewx-mqtt are detected from the observation and its unit", () => {
    const obs = state().obs;
    assert.deepStrictEqual(lc.detectPayloadKey(obs["wx/outTemp"], ["outTemp_C", "outTemp_F", "dateTime"], unitEnv),
        {payloadKey: "outTemp_F", unit: "degree_F"}, "database unit preferred");
    assert.deepStrictEqual(lc.detectPayloadKey(obs["wx/outTemp"], ["outTemp_C"], unitEnv), {payloadKey: "outTemp_C", unit: "degree_C"});
    assert.deepStrictEqual(lc.detectPayloadKey(obs["wx/windSpeed"], ["windSpeed_kph", "windSpeed_xyz"], unitEnv),
        {payloadKey: "windSpeed_kph", unit: "km_per_hour"});
    assert.deepStrictEqual(lc.detectPayloadKey(obs["wx/windDir"], ["windDir", "windDirection_x"], unitEnv),
        {payloadKey: "windDir", unit: "degree_compass"}, "unit without label");
    assert.deepStrictEqual(lc.detectPayloadKey(obs["wx/outTemp"], ["outTemp"], unitEnv), {payloadKey: "outTemp", unit: "degree_F"},
        "no unit labels: source unit system");
    assert.strictEqual(lc.detectPayloadKey(obs["wx/outTemp"], ["outTemp_unknown", "outTempBatteryStatus"], unitEnv), null);
    assert.strictEqual(lc.detectPayloadKey(obs["wx/rain"], ["rainRate_inch_per_hour"], unitEnv), null);
});

test("payload values in database units: detected, explicit (dotted path) and convertFunction sources", () => {
    const s = state();
    const sources = {"wx/outTemp": {auto: true}, "wx/windSpeed": {auto: true}, "wx/windDir": {payloadKey: "wind.dir"},
        "wx/rain": {payloadKey: "rain_mm", convertFunction: "(v) => v / 10", targetUnit: "cm"}};
    const env = Object.assign({}, unitEnv, {
        canConvert: (from, to) => unitEnv.canConvert(from, to) || (from === "cm" && to === "inch"),
        convert: (v, from, to) => from === "cm" ? v / 2.54 : unitEnv.convert(v, from, to),
    });
    const values = lc.payloadValues(s, sources, {outTemp_C: "20", windSpeed_kph: 16.09344, wind: {dir: 90}, rain_mm: 25.4, dateTime: 1}, env);
    assert.strictEqual(values["wx/outTemp"], 68);
    assert.ok(Math.abs(values["wx/windSpeed"] - 10) < 1e-9);
    assert.strictEqual(values["wx/windDir"], 90);
    assert.ok(Math.abs(values["wx/rain"] - 1) < 1e-9);
    assert.deepStrictEqual(lc.payloadValues(s, sources, {outTemp_C: null, wind: {}}, env), {});
    assert.strictEqual(Object.keys(s.autoKeys).length, 2, "detection cached per payload key set");
});

test("gauge data: newest MQTT value and the shared records, optionally aggregated", () => {
    const s = state();
    assert.strictEqual(s.obs["wx/outTemp"].latest, null);
    lc.addValue(s, "wx/outTemp", 3500, 99);
    assert.deepStrictEqual(s.obs["wx/outTemp"].latest, {ts: 3500, value: 99}, "needle follows MQTT even if the record is covered");
    lc.addValue(s, "wx/outTemp", 3610, 56);
    lc.addValue(s, "wx/outTemp", 3605, 40);
    assert.deepStrictEqual(s.obs["wx/outTemp"].latest, {ts: 3610, value: 56}, "older values do not move the needle");
    assert.deepStrictEqual(lc.gaugeSeries(s, "wx/outTemp", 3700 * 1000), [[3000, 50], [3300, 55], [3600, 52], [3900, 48]]);
    assert.deepStrictEqual(lc.gaugeSeries(s, "wx/rain", 3600 * 1000, {aggregateInterval: 1800, aggregateType: "sum"})
        .map((p) => [p[0], Math.round(p[1] * 10) / 10]), [[1800, 0.1], [3600, 0.5]]);
    assert.deepStrictEqual(lc.gaugeSeries(s, "wx/missing", 0), []);
});

const env = {
    format: (v, d) => Number(v).toFixed(d),
    unitString: (shown, unit) => unit || "",
    unitLabel: (t) => t,
    targetUnit: (g) => ({group_temperature: "degree_F", group_rain: "inch", group_direction: "degree_compass", group_speed: "mile_per_hour"})[g],
    convert: (v) => v,
    decode: (t) => t,
    text: (k) => k,
    formatInterval: (a, b) => a + "-" + b,
    formatDateTime: (ms) => "@" + ms,
    axisLabel: (v) => String(v),
    clipRect: (r) => r,
};

test("live view through PeriodChartCore: one marker per day inside the axis, native tooltip header", () => {
    const s = state();
    lc.addValue(s, "wx/outTemp", 3600 + 86400, 70, {dayBounds: () => [82800, 169200]});
    const data = lc.buildViewData(s, 0, {offsetSeconds: () => 0});
    const built = cc.buildOption({view: "live", data: data, chartConfig: chartsConfig.charts.temp, env: env, toolbox: false});
    const marks = built.option.series[0].markPoint.data;
    // the extreme of the first day (t = 3300) left the window
    assert.deepStrictEqual(marks.map((m) => m.name), ["max@" + (3600 + 86400) * 1000]);
    assert.strictEqual(built.option.toolbox.show, false);
    assert.ok(built.option.series.some((x) => x.id === cc.DAY_NIGHT) === false || data.sun_events.length > 1);
    assert.ok(built.hover.enter(0, marks[0].name));
    const html = built.option.tooltip.formatter([{axisValue: (3600 + 86400) * 1000}]);
    assert.ok(html.indexOf("@" + (3600 + 86400) * 1000) >= 0);
    assert.strictEqual(cc.chartShown(chartsConfig.charts.hidden, "live"), false);
    assert.strictEqual(cc.chartShown(chartsConfig.charts.hidden, "day"), true);
});
