"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const cc = require(path.join(__dirname, "..", "..", "skins", "Bootstrap", "js", "periodchartcore.js"));

const env = {
    format: (v, d) => Number(v).toFixed(d),
    unitString: (shown, unit) => (Array.isArray(unit) ? unit[1] : (unit || "")),
    unitLabel: (t) => ({degree_C: "°C", degree_F: "°F", mm: " mm", inch: " in", degree_compass: "°", km_per_hour: " km/h"})[t],
    targetUnit: (g) => ({group_temperature: "degree_C", group_rain: "mm", group_direction: "degree_compass", group_speed: "km_per_hour"})[g],
    convert: (v, from, to) => {
        if (from === "degree_F" && to === "degree_C") return (v - 32) * 5 / 9;
        if (from === "inch" && to === "mm") return v * 25.4;
        if (from === "mile_per_hour" && to === "km_per_hour") return v * 1.609344;
        return v;
    },
    decode: (t) => t,
    text: (k) => ({max: "Maximum", avg: "Average", Sum: "Sum"})[k] || k,
    formatInterval: (s, e) => s + "-" + e,
    axisLabel: (v) => String(v),
    clipRect: (r) => r,
};

function file(extra) {
    return Object.assign({
        schema_version: 1, kind: "calendar", period: "day", period_id: "20261118", state: "running",
        period_span: {start: 1000, end: 4600}, axis: {start: 1000, end: 4600},
        observations: {
            "wx/outTemp": {unit: "degree_F", group: "group_temperature", count: 3,
                stats: {min: [32, 1600], max: [50, 2200], avg: 41}},
            "wx/rain": {unit: "inch", group: "group_rain", count: 3, stats: {sum: 1, max: [0.5, 1900]}},
            "wx/wind": {unit: "mile_per_hour", group: "group_speed", count: 3,
                stats: {vecavg: 10, vecdir: 270}, stat_units: {vecdir: ["degree_compass", "group_direction"]}},
        },
        series: {
            "wx/outTemp/none/native": {unit: "degree_F", group: "group_temperature",
                points: [[700, 1000, 32], [1000, 1300, 50], [1900, 2200, null], [2200, 2500, 41, 1]]},
            "wx/rain/sum/PT1H": {unit: "inch", group: "group_rain",
                points: [[0, 3600, 1], [3600, 7200, null, 1]]},
            "wx/wind/vecdir/PT1H": {unit: "degree_compass", group: "group_direction",
                points: [[0, 3600, 270], [3600, 7200, 90, 1]]},
        },
        sun_events: [[1000, 1, "start"], [2000, 0.5, "rising"], [4600, 0, "end"]],
    }, extra || {});
}

function view(key, observation, aggregate, resolution, group, target) {
    return {key: key, observation: observation, aggregate_type: aggregate, resolution: resolution,
        obs_group: group, target_unit: target};
}

const chartConfig = {
    temp: {series: {outTemp: {label: "Temperature", lineColor: "#b44242", decimals: "1",
                showMaxMarkPoint: "true", showMinMarkPoint: "true", showAvgMarkLine: "true",
                views: {day: view("wx/outTemp/none/native", "wx/outTemp", null, "native", "group_temperature", "degree_C")}}}},
    rain: {series: {rain: {label: "Rain", plotType: "bar", decimals: "1", lineColor: "#428bca",
                showMaxMarkPoint: "true",
                views: {day: view("wx/rain/sum/PT1H", "wx/rain", "sum", "PT1H", "group_rain", "mm")}}}},
    dir: {series: {windDir: {label: "Direction", plotType: "scatter", decimals: "0",
                views: {day: view("wx/wind/vecdir/PT1H", "wx/wind", "vecdir", "PT1H", "group_direction", "degree_compass")}}}},
    missing: {series: {foo: {label: "Foo", views: {day: view("wx/foo/none/native", "wx/foo", null, "native", "", "")}}}},
};

test("findPoint uses (start, end] intervals", () => {
    const points = [{start: 0, end: 10}, {start: 10, end: 20}, {start: 30, end: 40}];
    assert.strictEqual(cc.findPoint(points, 0), -1);
    assert.strictEqual(cc.findPoint(points, 10), 0);
    assert.strictEqual(cc.findPoint(points, 10.5), 1);
    assert.strictEqual(cc.findPoint(points, 25), -1);
    assert.strictEqual(cc.findPoint(points, 40), 2);
    assert.strictEqual(cc.findPoint(points, 41), -1);
});

test("prepareSeries converts units, keeps provisional flags and flags missing series", () => {
    const [temp] = cc.prepareSeries(chartConfig.temp, file(), "day", env);
    assert.strictEqual(temp.points[0].start, 700000);
    assert.strictEqual(temp.points[0].value, 0);
    assert.strictEqual(temp.points[1].value, 10);
    assert.strictEqual(temp.points[2].value, null);
    assert.strictEqual(temp.points[3].provisional, true);
    assert.strictEqual(temp.unitLabel, "°C");
    assert.strictEqual(temp.label, "Temperature");
    assert.deepStrictEqual(temp.stats.max, {value: 10, ms: 2200000, unitLabel: "°C", group: "group_temperature"});
    assert.ok(Math.abs(temp.stats.avg.value - 5) < 1e-9);
    const [missing] = cc.prepareSeries(chartConfig.missing, file(), "day", env);
    assert.strictEqual(missing.missing, true);
    assert.deepStrictEqual(missing.points, []);
});

test("prepareSeries excludes a series hidden for the selected view", () => {
    const config = {series: {foo: {label: "Foo", views: {
                    year: Object.assign(view("wx/foo/avg/P1D", "wx/foo", "avg", "P1D", "group_temperature", "degree_C"),
                        {show: false}),
                }}}};
    assert.deepStrictEqual(cc.prepareSeries(config, file(), "year", env), []);
});

test("prepareSeries appends the translated aggregate type to the series label", () => {
    const config = {series: {foo: {label: "Outside temperature", views: {
                    year: view("wx/foo/max/P1D", "wx/foo", "max", "P1D", "group_temperature", "degree_C"),
                }}}};
    const [series] = cc.prepareSeries(config, file(), "year", env);
    assert.strictEqual(series.label, "Outside temperature (Maximum)");
});

test("stat_units are used for statistics with a different unit", () => {
    const [dir] = cc.prepareSeries(chartConfig.dir, file(), "day", env);
    assert.strictEqual(dir.stats.vecdir.value, 270);
    assert.strictEqual(dir.stats.vecdir.unitLabel, "°");
    assert.ok(Math.abs(dir.stats.vecavg.value - 16.09344) < 1e-9);
    assert.strictEqual(cc.statSuffix(dir, env), " (Ø 270°)");
});

test("line data is drawn at bucket end and broken at gaps", () => {
    const [temp] = cc.prepareSeries(chartConfig.temp, file(), "day", env);
    const data = cc.lineData(temp.points);
    // the null bucket is dropped; the break lies on an x value with data
    assert.deepStrictEqual(data.map((d) => d[0]), [1000000, 1300000, 1300000, 2500000]);
    assert.strictEqual(data[2][1], null);
    const gap = cc.lineData([{start: 0, end: 10, value: 1}, {start: 20, end: 30, value: 2}]);
    assert.deepStrictEqual(gap, [[10, 1], [10, null], [30, 2]]);
});

test("markers use server statistics; sums get a legend total instead of mark points", () => {
    const [temp] = cc.prepareSeries(chartConfig.temp, file(), "day", env);
    const m = cc.markers(temp, env);
    assert.deepStrictEqual(m.markPoint.data.map((p) => p.coord), [[2200000, 10], [1600000, 0]]);
    const clamped = cc.markers(temp, env, {startMs: 1700000, endMs: 2000000});
    assert.deepStrictEqual(clamped.markPoint.data.map((p) => p.coord), [[2000000, 10], [1700000, 0]]);
    assert.ok(Math.abs(m.markLine.data[0].yAxis - 5) < 1e-9);
    const [rain] = cc.prepareSeries(chartConfig.rain, file(), "day", env);
    assert.deepStrictEqual(cc.markers(rain, env), {});
    assert.strictEqual(cc.statSuffix(rain, env), " (Σ 25.4 mm)");
});

test("mark point labels at the axis ends align inwards; the avg label avoids a nearby max label", () => {
    const axis = {startMs: 1000000, endMs: 4600000};
    function tempWith(max, avg) {
        const f = file();
        f.observations["wx/outTemp"].stats = {min: [32, 1600], max: max, avg: avg};
        return cc.prepareSeries(chartConfig.temp, f, "day", env)[0];
    }
    let m = cc.markers(tempWith([50, 2200], 41), env, axis);
    assert.strictEqual(m.markPoint.data[0].label.align, undefined);
    assert.strictEqual(m.markLine.data[0].label.position, "insideEndTop");
    // max at the right end, far above the average: no conflict
    m = cc.markers(tempWith([50, 4500], 41), env, axis);
    assert.strictEqual(m.markPoint.data[0].label.align, "right");
    assert.strictEqual(m.markLine.data[0].label.position, "insideEndTop");
    // max at the right end, close to the average: the avg label moves to the left end
    m = cc.markers(tempWith([50, 4500], 49.5), env, axis);
    assert.strictEqual(m.markLine.data[0].label.position, "insideStartTop");
    // max at the left end never conflicts with the avg label at the right end
    m = cc.markers(tempWith([50, 1100], 49.5), env, axis);
    assert.strictEqual(m.markPoint.data[0].label.align, "left");
    assert.strictEqual(m.markLine.data[0].label.position, "insideEndTop");
});

test("min/max mark points are hoverable and show time, series and value", () => {
    const tipEnv = Object.assign({}, env, {formatDateTime: (ms) => "T" + ms});
    const config = {series: {outTemp: Object.assign({}, chartConfig.temp.series.outTemp, {
                views: {day: view("wx/outTemp/avg/PT1H", "wx/outTemp", "avg", "PT1H", "group_temperature", "degree_C")}})}};
    const data = file({series: {"wx/outTemp/avg/PT1H": {unit: "degree_F", group: "group_temperature",
                points: [[0, 3600, 41]]}}});
    const built = cc.buildOption({view: "day", data: data, chartConfig: config, env: tipEnv});
    const markPoint = built.option.series[0].markPoint;
    assert.notStrictEqual(markPoint.silent, true);
    assert.strictEqual(markPoint.tooltip.trigger, "item");
    const maxTip = markPoint.data[0].tooltip.formatter();
    assert.match(maxTip, /T2200000/);
    assert.match(maxTip, /Temperature \(Maximum\)/);   // base label, not "Temperature (Average)"
    assert.match(maxTip, /10\.0°C/);
    assert.match(maxTip, /#b44242/);
    assert.match(markPoint.data[1].tooltip.formatter(), /T1600000.*Temperature \(min\).*0\.0°C/s);

    const formatter = built.option.tooltip.formatter;
    const axisParams = [{axisValue: 3600000}];
    assert.match(formatter(axisParams), /Temperature \(Average\)/);
    assert.strictEqual(built.hover.enter(0, "max"), true);
    assert.strictEqual(formatter(axisParams), maxTip);
    assert.strictEqual(built.hover.leave(), true);
    assert.match(formatter(axisParams), /Temperature \(Average\)/);
    assert.strictEqual(built.hover.leave(), false);
    assert.strictEqual(built.hover.enter(5, "max"), false);
    assert.strictEqual(built.hover.enter(0, "avg"), false);
});

test("extreme tooltip escapes labels and needs a timestamp", () => {
    const series = {label: "<b>", color: "#000", decimals: 1, unitLabel: "°C",
        stats: {max: {value: 1, ms: 5000}, min: {value: 0, ms: null}}};
    assert.match(cc.extremeTooltip(series, "max", env), /&lt;b&gt; \(Maximum\)/);
    assert.strictEqual(cc.extremeTooltip(series, "min", env), "");
});

test("showEmpty applies only to periods ending after showEmptyStartDate", () => {
    const dayStartEnv = Object.assign({}, env, {dayStartMs: (text) => text === "1970-01-01" ? 0 : (text === "bad" ? NaN : 5000000)});
    const data = file();    // period_span 1000..4600 s
    assert.strictEqual(cc.showEmpty({}, data, dayStartEnv), false);
    assert.strictEqual(cc.showEmpty({showEmpty: "false", showEmptyStartDate: "1970-01-01"}, data, dayStartEnv), false);
    assert.strictEqual(cc.showEmpty({showEmpty: "true"}, data, dayStartEnv), true);
    assert.strictEqual(cc.showEmpty({showEmpty: "true", showEmptyStartDate: "1970-01-01"}, data, dayStartEnv), true);
    assert.strictEqual(cc.showEmpty({showEmpty: "true", showEmptyStartDate: "2026-01-01"}, data, dayStartEnv), false);
    assert.strictEqual(cc.showEmpty({showEmpty: "true", showEmptyStartDate: "bad"}, data, dayStartEnv), true);
    assert.strictEqual(cc.showEmpty({showEmpty: "true", showEmptyStartDate: "2026-01-01"}, data, env), true);
});

test("per-view plot_type overrides the series plotType", () => {
    const series = Object.assign({}, chartConfig.temp.series.outTemp, {views: {
            day: Object.assign(view("wx/outTemp/none/native", "wx/outTemp", null, "native", "group_temperature", "degree_C"),
                {plot_type: "bar"})}});
    const [asBar] = cc.prepareSeries({series: {outTemp: series}}, file(), "day", env);
    assert.strictEqual(asBar.plotType, "bar");
    const drawn = cc.buildOption({view: "day", data: file(), chartConfig: {series: {outTemp: series}}, env: env})
        .option.series.find((s) => s.id === "outTemp");
    assert.strictEqual(drawn.type, "custom");
    const [rain] = cc.prepareSeries(chartConfig.rain, file(), "day", env);
    assert.strictEqual(rain.plotType, "bar");
    const lineRain = {series: {rain: Object.assign({}, chartConfig.rain.series.rain, {views: {
                    day: Object.assign({}, chartConfig.rain.series.rain.views.day, {plot_type: "line"})}})}};
    assert.strictEqual(cc.prepareSeries(lineRain, file(), "day", env)[0].plotType, "line");
});

test("bars span start..end, are clipped and provisional bars are lighter", () => {
    const [rain] = cc.prepareSeries(chartConfig.rain, file(), "day", env);
    const render = cc.barRenderer(rain, env);
    const values = [0, 3600000, 25.4, 1];
    const api = {value: (i) => values[i], coord: ([x, y]) => [x / 10000, 100 - y]};
    const shape = render({coordSys: {}}, api);
    assert.strictEqual(shape.type, "group");
    const [body, edge] = shape.children;
    assert.strictEqual(body.shape.x, 0);
    assert.strictEqual(body.shape.width, 359);
    // the last pixel column is a semi-transparent seam, the bar still spans the whole interval
    assert.strictEqual(edge.shape.x, 359);
    assert.strictEqual(edge.shape.width, 1);
    assert.ok(edge.style.opacity < body.style.opacity);
    // adjacent bars share their edge (no gap), edges are rounded to whole pixels
    values[0] = 3600000; values[1] = 7255000;
    const next = render({coordSys: {}}, api);
    assert.strictEqual(next.children[0].shape.x, 360);
    assert.strictEqual(next.children[1].shape.x + next.children[1].shape.width, 726);
    values[0] = 0; values[1] = 3600000;
    assert.ok(Math.abs(body.shape.height - 25.4) < 1e-9);
    assert.ok(body.style.opacity < 1);
    // narrow bars have no seam
    values[1] = 30000;
    assert.strictEqual(render({coordSys: {}}, api).type, "rect");
    values[1] = 3600000;
    values[2] = NaN;
    assert.strictEqual(render({coordSys: {}}, api), null);
});

test("buildOption: axis range, day/night only for day/week, tooltip with interval and provisional", () => {
    const built = cc.buildOption({view: "day", data: file(), chartConfig: chartConfig.temp, env: env});
    const option = built.option;
    assert.strictEqual(option.xAxis.min, 1000000);
    assert.strictEqual(option.xAxis.max, 4600000);
    assert.strictEqual(option.toolbox.show, true);
    assert.deepStrictEqual(option.toolbox.feature.dataZoom, {yAxisIndex: "none"});
    assert.strictEqual(option.yAxis[0].axisLabel.formatter(5), "5");
    assert.strictEqual(option.yAxis[0].axisLabel.formatter(5.5), "5.5");
    assert.strictEqual(option.yAxis[0].axisLabel.formatter(1000), "1000");
    assert.strictEqual(option.yAxis[0].axisLabel.formatter(1000.5), "1000.5");
    assert.strictEqual(option.yAxis[0].axisLabel.formatter(4.9999999999), "5");
    const dayNight = option.series.find((s) => s.id === cc.DAY_NIGHT);
    assert.strictEqual(dayNight.markArea.data.length, 2);
    assert.strictEqual(dayNight.markArea.data[0][0].xAxis, 1000000);
    assert.strictEqual(option.legend.data.length, 1);
    const html = option.tooltip.formatter([{axisValue: 2400000}]);
    assert.match(html, /2200000-2500000/);
    assert.match(html, /5\.0°C \(provisional\)/);
    assert.strictEqual(option.tooltip.formatter([{axisValue: 1700000}]), "");

    const month = file({period: "month"});
    const monthOption = cc.buildOption({view: "month", data: month, chartConfig: chartConfig.temp, env: env}).option;
    assert.strictEqual(monthOption.series.find((s) => s.id === cc.DAY_NIGHT), undefined);
});

test("buildOption: bar charts start at zero, direction axis 0..360, legend selection kept", () => {
    const rain = cc.buildOption({view: "day", data: file(), chartConfig: chartConfig.rain, env: env,
        legendSelected: {"Rain (Sum)": false}}).option;
    assert.strictEqual(rain.series[0].type, "custom");
    assert.deepStrictEqual(rain.series[0].encode, {x: 4, y: 2});
    assert.deepStrictEqual(rain.series[0].data.map((point) => point[4]), [1800000]);
    assert.strictEqual(rain.tooltip.axisPointer.snap, true);
    assert.strictEqual(rain.yAxis[0].min, 0);
    assert.deepStrictEqual(rain.legend.selected, {"Rain (Sum)": false});
    assert.strictEqual(rain.legend.formatter("Rain (Sum)"), "Rain (Sum) (Σ 25.4 mm)");
    const rainTip = rain.tooltip.formatter([{axisValue: 5000000}]);
    assert.match(rainTip, /Rain.*-/);
    const dir = cc.buildOption({view: "day", data: file(), chartConfig: chartConfig.dir, env: env}).option;
    assert.strictEqual(dir.series[0].type, "scatter");
    assert.strictEqual(dir.yAxis[0].max, 360);
    assert.deepStrictEqual(dir.series[0].data, [[3600000, 270], [7200000, 90]]);
});

test("buildOption: visible max marker expands the value axis beyond averaged yearly points", () => {
    const annual = file({
        period: "year",
        observations: {
            "wx/outTemp": {unit: "degree_C", group: "group_temperature", count: 2,
                stats: {min: [10, 1600], max: [40, 2200], avg: 20}},
        },
        series: {
            "wx/outTemp/avg/P1D": {unit: "degree_C", group: "group_temperature",
                points: [[1000, 2000, 19], [2000, 3000, 21]]},
        },
    });
    const annualConfig = {series: {outTemp: {label: "Temperature", lineColor: "#b44242",
                showMaxMarkPoint: "true",
                views: {year: view("wx/outTemp/avg/P1D", "wx/outTemp", "avg", "P1D", "group_temperature", "degree_C")}}}};
    const option = cc.buildOption({view: "year", data: annual, chartConfig: annualConfig, env: env}).option;
    assert.ok(option.yAxis[0].max > 40);
    assert.strictEqual(option.series[0].markPoint.data[0].coord[1], 40);
});

test("minInterval: only its multiples are labelled, the axis reaches at least min + minInterval", () => {
    function uvOption(values) {
        const data = file({
            observations: {"wx/UV": {unit: "uv_index", group: "group_uv", count: values.length, stats: {}}},
            series: {"wx/UV/avg/PT1H": {unit: "uv_index", group: "group_uv",
                    points: values.map((v, i) => [i * 3600, (i + 1) * 3600, v])}},
        });
        const config = {series: {UV: {label: "UV", plotType: "bar", decimals: "0", yAxisMin: "0", minInterval: "1",
                    views: {day: view("wx/UV/avg/PT1H", "wx/UV", "avg", "PT1H", "group_uv", "uv_index")}}}};
        return cc.buildOption({view: "day", data: data, chartConfig: config, env: env}).option;
    }
    const low = uvOption([0, 0.4]);
    assert.strictEqual(low.yAxis[0].min, 0);
    assert.strictEqual(low.yAxis[0].max, 1);
    assert.strictEqual(low.yAxis[0].axisLabel.formatter(0.2), "");
    assert.strictEqual(low.yAxis[0].axisLabel.formatter(0.5), "");
    assert.strictEqual(low.yAxis[0].axisLabel.formatter(1), "1");
    assert.strictEqual(uvOption([0, 3]).yAxis[0].max, undefined);
});

test("alignedAxisMax fits multiples of minInterval onto the segments of the first axis", () => {
    const max = (top, segments) => cc.alignedAxisMax({min: 0, top: top, minInterval: 1}, segments);
    assert.strictEqual(max(-Infinity, 5), 1);   // no data: 0..1
    assert.strictEqual(max(0.4, 6), 1.2);       // step 0.2: 0 and 1 labelled
    assert.strictEqual(max(1.3, 6), 1.5);       // step 0.25
    assert.strictEqual(max(3, 6), 3);           // step 0.5
    assert.strictEqual(max(5.5, 7), 7);         // step 1
    assert.strictEqual(max(11, 5), 15);         // step 3
    assert.ok(Math.abs(cc.alignedSegments([0, 50, 100, 150, 200, 250, 300, 308.29]) - 6.1658) < 1e-9);
    assert.strictEqual(max(1.18, 6.1658), 1.23316);   // step 0.2 on a marker-expanded first axis
    let calls = [];
    const chart = {
        getModel: () => ({getComponent: () => ({axis: {scale: {getTicks: () => [0, 1, 2, 3, 4, 5, 6].map((v) => ({value: v}))}}})}),
        setOption: (option) => calls.push(option),
    };
    cc.alignAxes(chart, {option: {yAxis: [{}, {}]}, alignedAxes: [{index: 1, min: 0, top: 1.3, minInterval: 1}]});
    assert.deepStrictEqual(calls, [{yAxis: [{}, {max: 1.5}]}]);
    cc.alignAxes(chart, {option: {yAxis: [{}]}, alignedAxes: []});
    assert.strictEqual(calls.length, 1);
});

test("scatter dataReferences null out points whose reference is zero or missing", () => {
    const config = {series: {
            speed: {label: "Speed", views: {day: view("wx/s/none/native", "wx/s", null, "native", "group_speed", "km_per_hour")}},
            dir: {label: "Dir", plotType: "scatter", dataReferences: "speed",
                views: {day: view("wx/d/none/native", "wx/d", null, "native", "group_direction", "degree_compass")}},
        }};
    const data = file({series: {
            "wx/s/none/native": {unit: "km_per_hour", group: "group_speed", points: [[0, 300, 5], [300, 600, 0]]},
            "wx/d/none/native": {unit: "degree_compass", group: "group_direction", points: [[0, 300, 90], [300, 600, 180], [600, 900, 200]]},
        }});
    const prepared = cc.prepareSeries(config, data, "day", env);
    assert.deepStrictEqual(cc.scatterData(prepared[1], prepared), [[300000, 90, 5], [600000, null, 0], [900000, null, null]]);
});

test("scatter with dataReferences works like Live: reference-only series, label, symbolSize data, tooltip", () => {
    const config = {series: {
            dist: {label: "Distance", plotType: "scatter", dataReferences: "count", decimals: "0", lineColor: "#fc7f03",
                symbol: "path://M0 0", symbolSize: "function (data) { return 5 + 3 * Math.sqrt(data[2]); }",
                views: {day: view("wx/d/none/native", "wx/d", null, "native", "group_distance", "km"),
                    week: view("wx/d/avg/PT1H", "wx/d", "avg", "PT1H", "group_distance", "km")}},
            count: {label: "Strikes", plotType: "scatter", decimals: "0",
                views: {day: view("wx/c/none/native", "wx/c", null, "native", "group_count", "count"),
                    week: Object.assign(view("wx/c/sum/PT1H", "wx/c", "sum", "PT1H", "group_count", "count"), {show: false})}},
        }};
    const data = file({period: "week", series: {
            "wx/d/avg/PT1H": {unit: "km", group: "group_distance", points: [[0, 3600, 12], [3600, 7200, 30]]},
            "wx/c/sum/PT1H": {unit: "count", group: "group_count", points: [[0, 3600, 4], [3600, 7200, 0]]},
        }, observations: {}});
    const built = cc.buildOption({view: "week", data: data, chartConfig: config, env: env});
    const option = built.option;
    assert.deepStrictEqual(option.series.filter((s) => s.id !== cc.DAY_NIGHT).map((s) => s.id), ["dist"]);
    assert.strictEqual(option.yAxis.length, 1);
    assert.strictEqual(option.series[0].name, "Strikes / Distance (Average)");
    assert.deepStrictEqual(option.legend.data, [{name: "Strikes / Distance (Average)", icon: "path://M0 0"}]);
    assert.deepStrictEqual(option.series[0].data, [[3600000, 12, 4]]);
    assert.strictEqual(option.series[0].symbolSize(option.series[0].data[0]), 11);
    assert.match(option.tooltip.formatter([{axisValue: 1800000}]), /Strikes \/ Distance \(Average\).*4 \/ 12/s);
    assert.strictEqual(option.tooltip.formatter([{axisValue: 5400000}]), "");
    assert.strictEqual(cc.hasData(built.series), true);
    assert.strictEqual(built.series.find((s) => s.id === "count").referenceOnly, true);
    // without references a scatter series is drawn on its own (unlike Live)
    const alone = cc.buildOption({view: "day", data: file({series: {
                "wx/c/none/native": {unit: "count", group: "group_count", points: [[0, 300, 2]]},
            }}), chartConfig: {series: {count: config.series.count}}, env: env}).option;
    assert.deepStrictEqual(alone.series.filter((s) => s.id !== cc.DAY_NIGHT).map((s) => s.id), ["count"]);
});

test("hasData ignores null values and counts zero as data", () => {
    assert.strictEqual(cc.hasData([{plotType: "line", points: [{value: null}]}]), false);
    assert.strictEqual(cc.hasData([{plotType: "bar", points: [{value: 0}]}]), true);
    assert.strictEqual(cc.hasData([{plotType: "scatter", points: [{end: 1, value: null}], options: {}}]), false);
});

const emptySeriesConfig = (extra, chartExtra) => Object.assign({series: {
        temp: {label: "Temp", views: {day: view("wx/t/none/native", "wx/t", null, "native", "group_temperature", "degree_C"),
                live: view("wx/t/none/native", "wx/t", null, "native", "group_temperature", "degree_C")}},
        rain: Object.assign({label: "Rain", plotType: "bar", yAxisIndex: "1",
            views: {day: view("wx/r/sum/PT1H", "wx/r", "sum", "PT1H", "group_rain", "mm"),
                live: view("wx/r/sum/PT1H", "wx/r", "sum", "PT1H", "group_rain", "mm")}}, extra || {}),
        speed: {label: "Speed", yAxisIndex: "2",
            views: {day: view("wx/s/none/native", "wx/s", null, "native", "group_speed", "km_per_hour"),
                live: view("wx/s/none/native", "wx/s", null, "native", "group_speed", "km_per_hour")}},
    }}, chartExtra || {});
const emptySeriesData = () => file({series: {
        "wx/t/none/native": {unit: "degree_C", group: "group_temperature", points: [[0, 300, 5]]},
        "wx/r/sum/PT1H": {unit: "mm", group: "group_rain", points: [[0, 3600, null]]},
        "wx/s/none/native": {unit: "km_per_hour", group: "group_speed", points: [[0, 300, 0]]},
    }, observations: {}});
const drawnIds = (option) => option.series.filter((s) => s.id !== cc.DAY_NIGHT).map((s) => s.id);

test("period views hide series without non-null values together with their y axis", () => {
    const option = cc.buildOption({view: "day", data: emptySeriesData(), chartConfig: emptySeriesConfig(), env: env}).option;
    assert.deepStrictEqual(drawnIds(option), ["temp", "speed"]);
    assert.deepStrictEqual(option.legend.data.map((l) => l.name), ["Temp", "Speed"]);
    assert.strictEqual(option.yAxis.length, 2);
    assert.strictEqual(option.series.find((s) => s.id === "speed").yAxisIndex, 1);
    assert.strictEqual(option.yAxis[1].name, " km/h");
});

test("Live hides empty series as the period views do", () => {
    const option = cc.buildOption({view: "live", data: emptySeriesData(), chartConfig: emptySeriesConfig(), env: env}).option;
    assert.deepStrictEqual(drawnIds(option), ["temp", "speed"]);
    assert.deepStrictEqual(option.legend.data.map((l) => l.name), ["Temp", "Speed"]);
    assert.strictEqual(option.yAxis.length, 2);
    const kept = cc.buildOption({view: "live", data: emptySeriesData(),
        chartConfig: emptySeriesConfig({showEmpty: "true"}), env: env}).option;
    assert.deepStrictEqual(drawnIds(kept), ["temp", "rain", "speed"]);
});

test("Live charts with bars end at the end of the running bar interval, keeping the window length", () => {
    const data = () => Object.assign(emptySeriesData(), {axis: {start: 60, end: 7260}});
    const withBars = data();
    withBars.series["wx/r/sum/PT1H"].points = [[3600, 7200, 1], [7200, 10800, 0.2, 1]];
    const option = cc.buildOption({view: "live", data: withBars, chartConfig: emptySeriesConfig(), env: env}).option;
    assert.strictEqual(option.xAxis.max, 10800000);
    assert.strictEqual(option.xAxis.min, 3600000);
    const linesOnly = cc.buildOption({view: "live", data: data(), chartConfig: emptySeriesConfig(), env: env}).option;
    assert.strictEqual(linesOnly.xAxis.max, 7260000);
    assert.strictEqual(linesOnly.xAxis.min, 60000);
});

test("series showEmpty keeps an empty series, inherited from the chart unless set on the series", () => {
    const dayStartEnv = Object.assign({}, env, {dayStartMs: (text) => text === "1970-01-01" ? 0 : 5000000});
    const build = (extra, chartExtra) => drawnIds(cc.buildOption({view: "day", data: emptySeriesData(),
        chartConfig: emptySeriesConfig(extra, chartExtra), env: dayStartEnv}).option);
    assert.deepStrictEqual(build({showEmpty: "true"}), ["temp", "rain", "speed"]);
    assert.deepStrictEqual(build({showEmpty: "true", showEmptyStartDate: "1970-01-01"}), ["temp", "rain", "speed"]);
    assert.deepStrictEqual(build({showEmpty: "true", showEmptyStartDate: "2026-01-01"}), ["temp", "speed"]);
    assert.deepStrictEqual(build({}, {showEmpty: "true"}), ["temp", "rain", "speed"]);
    assert.deepStrictEqual(build({}, {showEmpty: "true", showEmptyStartDate: "2026-01-01"}), ["temp", "speed"]);
    assert.deepStrictEqual(build({showEmpty: "false"}, {showEmpty: "true"}), ["temp", "speed"]);
});

test("a scatter series whose points are all nulled by its references counts as empty", () => {
    const config = {series: {
            speed: {label: "Speed", views: {day: view("wx/s/none/native", "wx/s", null, "native", "group_speed", "km_per_hour")}},
            dir: {label: "Dir", plotType: "scatter", dataReferences: "speed",
                views: {day: view("wx/d/none/native", "wx/d", null, "native", "group_direction", "degree_compass")}},
        }};
    const data = file({series: {
            "wx/s/none/native": {unit: "km_per_hour", group: "group_speed", points: [[0, 300, 0]]},
            "wx/d/none/native": {unit: "degree_compass", group: "group_direction", points: [[0, 300, 90]]},
        }, observations: {}});
    const built = cc.buildOption({view: "day", data: data, chartConfig: config, env: env});
    assert.deepStrictEqual(drawnIds(built.option), ["speed"]);
    assert.strictEqual(built.series.find((s) => s.id === "dir").empty, true);
});

test("missing unit conversion keeps the database unit and its label", () => {
    const noConv = Object.assign({}, env, {canConvert: (from, to) => !(from === "degree_F" && to === "degree_C")});
    const [temp] = cc.prepareSeries(chartConfig.temp, file(), "day", noConv);
    assert.strictEqual(temp.unitLabel, "°F");
    assert.strictEqual(temp.points[1].value, 50);
    assert.strictEqual(temp.stats.max.value, 50);
    assert.strictEqual(temp.stats.max.unitLabel, "°F");
});

test("escapeHtml and option parsing", () => {
    assert.strictEqual(cc.escapeHtml("<a href='x'>&</a>"), "&lt;a href=&#39;x&#39;&gt;&amp;&lt;/a&gt;");
    assert.strictEqual(cc.boolOption("True", false), true);
    assert.strictEqual(cc.boolOption(undefined, true), true);
    assert.strictEqual(cc.boolOption(undefined, false), false);
    assert.strictEqual(cc.boolOption("true", false), true);
    assert.strictEqual(cc.numberOption("x", 3), 3);
    assert.strictEqual(cc.numberOption("2", 3), 2);
});
