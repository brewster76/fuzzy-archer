let maxOpacity = 255 * 0.55;
let windRadarChart;
let windRadarPinnedDirection = null;
let windRadarTooltip;
let windRadarData;
let windRadarScaleLabels = [];

function loadGauges() {
    let gaugePanel = document.getElementById("gaugePanel");
    if (gaugePanel !== null && gaugePanel !== undefined && window.getComputedStyle(gaugePanel).display === 'none') {
        gaugePanel.remove();
        document.getElementById("mainPanel").setAttribute("class", "col-12 mt-1");
        return;
    }
    DebugLog.log("gauges", "rebuild");
    for (let gaugeId of Object.keys(weewxData.gauges)) {
        try {
            loadGauge(gaugeId);
        } catch (err) {
            // one broken gauge must not leave the remaining gauges and the wind radar unbuilt
            console.warn("Could not build gauge " + gaugeId + ":", err);
            DebugLog.log("ERROR", "gauge " + gaugeId + ": " + (err && err.message ? err.message : err));
            let element = document.getElementById(gaugeId + "Gauge");
            let broken = element !== null ? echarts.getInstanceByDom(element) : undefined;
            if (broken !== undefined) {
                broken.dispose();   // an instance without option would break updateGauges (getOption() undefined)
            }
            gauges[gaugeId + "Gauge"] = undefined;
        }
    }
    loadWindRadar();
}

function loadGauge(gaugeId) {
    let documentGaugeId = gaugeId + "Gauge";

    if (gauges[documentGaugeId] !== undefined) {
        gauges[documentGaugeId].dispose();
        gauges[documentGaugeId] = undefined;
    }

    let gaugeElement = document.getElementById(documentGaugeId);
    if (gaugeElement === null || gaugeElement === undefined) {
        return;
    }
    let gauge = echarts.init(gaugeElement, CHART_THEME, chartInitOptions({
        locale: eChartsLocale
    }));
    gauge.weewxData = weewxData.gauges[gaugeId];
    gauge.weewxData.observationType = gaugeId;
    gauge.weewxData.dataset = {
        weewxColumn: gaugeId
    };
    gauge.weewxData.dataset.data = getGaugeSeries(gauge.weewxData);
    gauges[documentGaugeId] = gauge;
    observeVisibility(gaugeElement, function (visible) {
        let current = gauges[documentGaugeId];
        if (visible && current !== undefined && current.stale) {
            updateGauges(gaugeUpdateKeys(current));
        }
    });
    let colors = [];
    let gaugePitchPrecision = gauge.weewxData["gauge_pitch_precision"] === undefined ? 1 : gauge.weewxData["gauge_pitch_precision"];
    let minvalue = gauge.weewxData.minvalue;
    let maxvalue = gauge.weewxData.maxvalue;
    let splitnumber = gauge.weewxData.splitnumber;
    let gaugeName = gauge.weewxData.gaugeName === undefined ? weewxData.labels.Generic[gaugeId] : gauge.weewxData.gaugeName;
    let axisTickSplitNumber = 5;
    gauge.weewxData.heatMapEnabled = parseBooleanDefaultTrue(gauge.weewxData.heatMapEnabled);
    gauge.weewxData.stuckNeedleEnabled = parseBooleanDefaultTrue(gauge.weewxData.stuckNeedleEnabled);
    if (gauge.weewxData.obs_group === "group_direction") {
        minvalue = 0;
        maxvalue = 360;
        splitnumber = 4;
        axisTickSplitNumber = 4;
        colors = [[0.25, gauge.weewxData.lineColorN], [0.5, gauge.weewxData.lineColorS], [0.75, gauge.weewxData.lineColorS], [1, gauge.weewxData.lineColorN]];
        gauge.weewxData.directionValuesEnabled = parseBooleanDefaultFalse(gauge.weewxData.directionValuesEnabled);
    } else {
        let lineColors = Array.isArray(gauge.weewxData.lineColor) ? gauge.weewxData.lineColor : [gauge.weewxData.lineColor];
        let lineColorUntilValues = Array.isArray(gauge.weewxData.lineColorUntil) ? gauge.weewxData.lineColorUntil : [gauge.weewxData.lineColorUntil];
        let range = maxvalue - minvalue;
        for (let i = 0; i < lineColors.length; i++) {
            let untilValue = lineColorUntilValues[i].toLowerCase();
            if (isNaN(untilValue)) {
                if (untilValue === 'maxvalue') {
                    untilValue = maxvalue;
                } else if (untilValue === 'minvalue') {
                    untilValue = minvalue;
                } else {
                    console.log("Invalid value: " + untilValue);
                    untilValue = maxvalue;
                }
            } else {
                untilValue = untilValue;
            }
            colors.push([(untilValue - minvalue) / range, lineColors[i]]);
        }
    }
    let gaugeOption = getGaugeOption(gaugeName, minvalue, maxvalue, splitnumber, axisTickSplitNumber, colors, weewxData.units.Labels[gauge.weewxData.target_unit], gauge.weewxData);
    if (gauge.weewxData.obs_group === "group_direction") {
        gauge.isCircular = true;
        gaugeOption.series[0].startAngle = 90;
        gaugeOption.series[0].endAngle = -270;
        if (gaugeOption.series[1] !== undefined) {
            gaugeOption.series[1].startAngle = 90;
            gaugeOption.series[1].endAngle = -270;
        }
        gaugeOption.series[0].axisLabel.distance = 10;
        gaugeOption.series[0].axisLabel.fontSize = remPx(gauge.weewxData.labelFontSize, 12);
        gaugeOption.series[0].axisLabel.fontWeight = 'bold';
        gaugeOption.series[0].axisLabel.formatter = function (value) {
            if (value === 0)
                return weewxData.labels.hemispheres === undefined ? "N" : weewxData.labels.hemispheres[0];
            if (value === 90)
                return weewxData.labels.hemispheres === undefined ? "E" : weewxData.labels.hemispheres[2];
            if (value === 180)
                return weewxData.labels.hemispheres === undefined ? "S" : weewxData.labels.hemispheres[1];
            if (value === 270)
                return weewxData.labels.hemispheres === undefined ? "W" : weewxData.labels.hemispheres[3];
        };
        gaugeOption.series[0].title.offsetCenter = ['0', '-25%'];
        gaugeOption.series[0].detail.offsetCenter = ['0', '30%'];
        if (gauge.weewxData.directionValuesEnabled) {
            gaugeOption.series[0].detail.formatter = function (value) {
                let ordinals = weewxData.units.Ordinates.directions === undefined ? ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW', 'N/A'] : weewxData.units.Ordinates.directions;
                if (isNaN(value)) {
                    return ordinals[-1];
                }
                let sectorSize = 360.0 / ((ordinals.length) - 1);
                let degree = (value + sectorSize / 2.0) % 360.0;
                let sector = Math.floor(degree / sectorSize);
                return ordinals[sector];
            };
        }
    }
    gauge.setOption(gaugeOption);
}

/** Display value (target_unit of the gauge) of a database value of the gauge's Live observation. */
function toGaugeUnit(gaugeConfig, value) {
    let obs = LiveStore.observation(gaugeConfig.observation);
    if (obs === undefined || value === null || value === undefined || !Number.isFinite(Number(value))) {
        return null;
    }
    return LiveStore.convert(Number(value), obs.unit, gaugeConfig.target_unit);
}

/** Heat map data of a gauge: [[end (ms), display value], ...] of the shared Live observation. */
function getGaugeSeries(gaugeConfig) {
    return LiveStore.gaugeSeries(gaugeConfig.observation, {
        aggregateInterval: gaugeConfig.aggregateInterval,
        aggregateType: gaugeConfig.aggregateType,
    }).map(function (point) {
        return [point[0], toGaugeUnit(gaugeConfig, point[1])];
    });
}

/**
 * Updates the gauges of the given Live observations: heat map and needle (newest MQTT value).
 * Gauges off screen are only marked stale and updated when they are scrolled into view.
 */
function updateGauges(keys) {
    for (let gaugeId of Object.keys(gauges)) {
        let gauge = gauges[gaugeId];
        if (gauge === undefined || gauge === null || keys.indexOf(gauge.weewxData.observation) < 0) {
            continue;
        }
        if (!isInView(gauge.getDom())) {
            gauge.stale = true;
            continue;
        }
        gauge.stale = false;
        let value = toGaugeUnit(gauge.weewxData, LiveStore.latest(gauge.weewxData.observation));
        if (value === null) {
            continue;
        }
        gauge.weewxData.dataset.data = getGaugeSeries(gauge.weewxData);
        let option = gauge.getOption();
        if (option.series[1] !== undefined) {
            let valueSeries = option.series[0];
            option.series[1].axisLine.lineStyle.color = getHeatColor(valueSeries.max, valueSeries.min, valueSeries.splitNumber, valueSeries.axisTick.splitNumber, gauge.weewxData.dataset.data);
            gauge.setOption(option);
        }
        updateGaugeValue(value, gauge);
    }
    // some stations update windSpeed more often than gust: if the current speed > gust, only the gust needle
    // follows the speed until the next gust value arrives
    let speedGauge = gauges.windSpeedGauge;
    let gustGauge = gauges.windGustGauge;
    if (speedGauge !== undefined && gustGauge !== undefined && keys.indexOf(speedGauge.weewxData.observation) >= 0
        && isInView(gustGauge.getDom())) {
        let speed = toGaugeUnit(speedGauge.weewxData, LiveStore.latest(speedGauge.weewxData.observation));
        let gust = gustGauge.getOption().series[0].data[0].value;
        if (speed !== null && (gust === null || gust === undefined || !Number.isFinite(Number(gust)) || speed > Number(gust))) {
            updateGaugeValue(speed, gustGauge);
        }
    }
}

/** Keys that bring an off-screen gauge up to date (the gust needle also follows the wind speed). */
function gaugeUpdateKeys(gauge) {
    let keys = [gauge.weewxData.observation];
    if (gauge === gauges.windGustGauge && gauges.windSpeedGauge !== undefined) {
        keys.push(gauges.windSpeedGauge.weewxData.observation);
    }
    return keys;
}

function updateGaugeValue(newValue, gauge) {
    let option = gauge.getOption();
    option.series[0].pointer.show = true;
    let currentValue = option.series[0].data[0].value;
    if (gauge.isCircular !== undefined && gauge.isCircular && Math.abs(newValue - currentValue) > 180) {
        let currentAnimationEasingUpdate = option.series[0].animationEasingUpdate;
        let currentAnimationSetting = option.animation;
        option.series[0].animationEasingUpdate = 'linear';
        let toNorth = 360;
        let fromNorth = 0;
        if (currentValue < 180) {
            toNorth = 0;
            fromNorth = 360;
        }
        option.series[0].data[0].value = toNorth;
        gauge.setOption(option);
        option.animation = false;
        option.series[0].data[0].value = fromNorth;
        gauge.setOption(option);
        option.animation = currentAnimationSetting;
        option.series[0].animationEasingUpdate = currentAnimationEasingUpdate;
        option.series[0].data[0].value = newValue;
        gauge.setOption(option);
    } else {
        option.series[0].data[0].value = newValue;
    }
    gauge.setOption(option);
}

function isWindRadarEnabled() {
    let enabled = weewxData && weewxData.gauges && weewxData.gauges.wind_radar &&
        weewxData.gauges.wind_radar.enabled;
    return enabled !== undefined && enabled !== null && String(enabled).toLowerCase() === "true";
}

function loadWindRadar() {
    let element = document.getElementById("windRadarChart");
    if (!isWindRadarEnabled() || element === null || element === undefined) {
        if (windRadarChart !== undefined) {
            windRadarChart.dispose();
            windRadarChart = undefined;
        }
        if (windRadarTooltip !== undefined) {
            windRadarTooltip.remove();
            windRadarTooltip = undefined;
        }
        windRadarPinnedDirection = null;
        return;
    }

    if (windRadarChart === undefined) {
        windRadarChart = echarts.init(element, CHART_THEME, chartInitOptions({locale: eChartsLocale}));
        windRadarTooltip = document.createElement("div");
        windRadarTooltip.className = "windRadarTooltip";
        windRadarTooltip.setAttribute("role", "tooltip");
        windRadarTooltip.setAttribute("aria-live", "polite");
        element.appendChild(windRadarTooltip);
        windRadarScaleLabels = [];
        for (let i = 0; i < 4; i++) {
            let label = document.createElement("div");
            label.className = "windRadarScaleLabel";
            label.setAttribute("aria-hidden", "true");
            element.appendChild(label);
            windRadarScaleLabels.push(label);
        }

        windRadarChart.getZr().on("mousemove", function (event) {
            if (windRadarPinnedDirection !== null) {
                return;
            }
            let direction = getWindRadarDirectionAtEvent(event);
            element.style.cursor = direction === null ? "" : "pointer";
            showWindRadarTooltip(direction, event);
        });
        windRadarChart.getZr().on("click", function (event) {
            let direction = getWindRadarDirectionAtEvent(event);
            windRadarPinnedDirection = direction;
            element.style.cursor = direction === null ? "" : "pointer";
            showWindRadarTooltip(direction, event);
        });
        windRadarChart.getZr().on("globalout", function () {
            if (windRadarPinnedDirection === null) {
                element.style.cursor = "";
                showWindRadarTooltip(null);
            }
        });
    }
    updateWindRadar();
}

function getWindRadarDirectionAtEvent(event) {
    let x = Number(event.offsetX);
    let y = Number(event.offsetY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return null;
    }
    return WindRadarCore.directionIndexAtPoint(
        x, y, windRadarChart.getWidth(), windRadarChart.getHeight());
}

function showWindRadarTooltip(directionIndex, event) {
    if (windRadarTooltip === undefined) {
        return;
    }
    if (directionIndex === null || directionIndex === undefined) {
        windRadarTooltip.style.display = "none";
        return;
    }
    let labels = getWindRadarDirectionLabels();
    let speedConfig = weewxData.gauges.windSpeed || {};
    let gustConfig = weewxData.gauges.windGust || {};
    let decimals = Number.isInteger(Number(speedConfig.decimals)) ? Number(speedConfig.decimals) : 1;
    let unit = weewxData.units.Labels[speedConfig.target_unit] || "";
    if (windRadarData === undefined) {
        updateWindRadar();
    }
    let heading = document.createElement("div");
    heading.className = "windRadarTooltipHeading";
    heading.textContent = labels[directionIndex];
    let rows = [
        [speedConfig.gaugeName || weewxData.labels.Generic.windSpeed || "Wind speed", windRadarData.speed[directionIndex]],
        [gustConfig.gaugeName || weewxData.labels.Generic.windGust || "Gust", windRadarData.gust[directionIndex]],
    ];
    while (windRadarTooltip.firstChild !== null) {
        windRadarTooltip.removeChild(windRadarTooltip.firstChild);
    }
    windRadarTooltip.appendChild(heading);
    for (let row of rows) {
        let line = document.createElement("div");
        line.textContent = decodeHtml(row[0]) + ": " + format(row[1], decimals) + getUnitString(row[1], unit);
        windRadarTooltip.appendChild(line);
    }
    let x = Number(event && event.offsetX);
    let y = Number(event && event.offsetY);
    let width = windRadarChart.getWidth();
    let height = windRadarChart.getHeight();
    windRadarTooltip.style.display = "block";
    windRadarTooltip.style.left = Math.max(0, Math.min(Number.isFinite(x) ? x + 12 : width / 2, width - windRadarTooltip.offsetWidth)) + "px";
    windRadarTooltip.style.top = Math.max(0, Math.min(Number.isFinite(y) ? y + 12 : height / 2, height - windRadarTooltip.offsetHeight)) + "px";
}

function getWindRadarDirectionLabels() {
    let configured = weewxData.units && weewxData.units.Ordinates && weewxData.units.Ordinates.directions;
    return WindRadarCore.compassLabels(configured);
}

/** Archive records of the rolling window [[end (ms), display value], ...] of a wind radar observation. */
function getWindRadarRows(observation) {
    let gaugeConfig = weewxData.gauges[observation];
    if (gaugeConfig === undefined || !gaugeConfig.observation) {
        return [];
    }
    let rows = [];
    for (let record of LiveStore.records(gaugeConfig.observation)) {
        let value = toGaugeUnit(gaugeConfig, record[1]);
        if (value !== null && Number.isFinite(Number(value))) {
            rows.push([record[0], Number(value)]);
        }
    }
    return rows;
}

function updateWindRadar() {
    if (windRadarChart === undefined || !isWindRadarEnabled()) {
        return;
    }
    windRadarData = WindRadarCore.calculate(
        getWindRadarRows("windDir"),
        getWindRadarRows("windSpeed"),
        getWindRadarRows("windGust"));
    let speedConfig = weewxData.gauges.windSpeed || {};
    let gustConfig = weewxData.gauges.windGust || {};
    let unit = weewxData.units.Labels[speedConfig.target_unit] || "";
    let decimals = Number.isInteger(Number(speedConfig.decimals)) ? Number(speedConfig.decimals) : 1;
    let speedName = speedConfig.gaugeName === undefined ?
        (weewxData.labels.Generic.windSpeed || "Wind speed") : decodeHtml(speedConfig.gaugeName);
    let gustName = gustConfig.gaugeName === undefined ?
        (weewxData.labels.Generic.windGust || "Gust") : decodeHtml(gustConfig.gaugeName);
    let radarConfig = weewxData.gauges.wind_radar || {};
    let speedColor = radarConfig.wind_speed_color;
    let gustColor = radarConfig.wind_gust_color;
    windRadarChart.setOption(WindRadarCore.buildOption(windRadarData, {
        speedName: speedName,
        gustName: gustName,
        speedColor: speedColor,
        gustColor: gustColor,
        directionLabels: getWindRadarDirectionLabels(),
        unit: unit,
        decimals: decimals,
        format: function (value) { return format(value, decimals); },
    }));
    updateWindRadarScaleLabels(decimals);
}

function updateWindRadarScaleLabels(decimals) {
    let width = windRadarChart.getWidth();
    let height = windRadarChart.getHeight();
    let centerX = width * 0.5;
    let centerY = height * 0.48;
    let radius = Math.min(width, height) / 2 * 0.65;
    let step = windRadarData.axisMax / windRadarScaleLabels.length;
    for (let index = 0; index < windRadarScaleLabels.length; index++) {
        let value = step * (index + 1);
        let label = windRadarScaleLabels[index];
        label.textContent = format(value, decimals);
        label.style.left = (centerX + 5) + "px";
        label.style.top = (centerY - radius * (index + 1) / windRadarScaleLabels.length) + "px";
    }
}

function parseBooleanDefaultTrue(value) {
    return parseBoolean(value, true);
}

function parseBooleanDefaultFalse(value) {
    return parseBoolean(value, false);
}

function parseBoolean(value, defaultValue) {
    // loadGauge() stores the parsed result back into the config, so a rebuild sees a boolean
    if (typeof value === "boolean") {
        return value;
    }
    if (value !== undefined && value !== null) {
        let text = String(value).toLowerCase();
        if (text === "false") {
            return false;
        } else if (text === "true") {
            return true;
        }
    }
    return defaultValue;
}

function getGaugeOption(name, min, max, splitNumber, axisTickSplitNumber, lineColor, unit, weewxData) {
    name = decodeHtml(name);
    let decimals = Number(weewxData.decimals);
    let value = toGaugeUnit(weewxData, LiveStore.latest(weewxData.observation));
    let data = weewxData.dataset.data;
    if (value === null && data !== undefined && data.length > 0) {
        let index = 1;
        while (value === null && index <= data.length) {
            value = data.slice(index++ * -1)[0][1];
            if (!weewxData.stuckNeedleEnabled) {
                break;
            }
        }
    }
    let option = {
        animation: parseBooleanDefaultTrue(weewxData.animation),
        animationDurationUpdate: 750,
        series: [{
            name: name,
            type: 'gauge',
            min: Number(min),
            max: Number(max),
            splitNumber: Number(splitNumber),
            radius: '95%',
            axisLine: {
                lineStyle: {
                    width: 8,
                    color: lineColor,
                    shadowBlur: 3
                }
            },
            pointer: {
                show: !isNaN(parseFloat(value)),
                width: 5,
                itemStyle: {
                    color: '#428bca',
                    shadowBlur: 3
                }
            },
            axisTick: {
                splitNumber: axisTickSplitNumber,
                length: 4,
                lineStyle: {
                    color: 'auto'
                }
            },
            splitLine: {
                length: 6,
                lineStyle: {
                    color: 'auto'
                }
            },
            axisLabel: {
                fontWeight: 'normal',
                fontSize: remPx(weewxData.labelFontSize, 8),
                color: weewxData.labelColor === undefined ? '#777' : weewxData.labelColor,
                formatter: function (value, index) {
                    return round(value, 1);
                }
            },
            title: {
                fontWeight: 'normal',
                fontSize: remPx(weewxData.titleFontSize, 10),
                color: weewxData.titleColor === undefined ? '#777' : weewxData.titleColor,
                offsetCenter: ['0', '28%']
            },
            detail: {
                fontWeight: 'bold',
                fontSize: remPx(weewxData.detailFontSize, 12),
                color: weewxData.detailColor === undefined ? '#777' : weewxData.detailColor,
                formatter: function (value) {
                    if (isNaN(value)) {
                        return undefined;
                    } else {
                        if (decimals !== undefined && decimals >= 0) {
                            value = format(value, decimals);
                        }
                        return value + getUnitString(value, unit);
                    }
                },
                offsetCenter: ['0', '70%']
            },
            data: [{
                value: value,
                name: name
            }
            ]
        },
        ]
    };
    if (weewxData.heatMapEnabled) {
        option.series.push({
            name: "heat",
            z: -1,
            type: 'gauge',
            min: Number(min),
            max: Number(max),
            splitNumber: 0,
            radius: '95%',
            axisLine: {
                lineStyle: {
                    width: '100%',
                    color: getHeatColor(max, min, splitNumber, axisTickSplitNumber, data),
                    shadowBlur: 3,
                }
            },
            pointer: {
                width: 5,
                itemStyle: {
                    color: '#428bca',
                    shadowBlur: 3
                }
            },
            axisTick: {
                show: false,
            },
            splitLine: {
                show: false,
            },
            axisLabel: {
                show: false,
            }
        });
    }
    return option;
}
onWindowResize(function () {
    DebugLog.time("gaugeResize", function () {
        for (let gaugeId of Object.keys(gauges)) {
            resizeChartIfNeeded(gauges[gaugeId]);
        }
        if (resizeChartIfNeeded(windRadarChart)) {
            updateWindRadar();
        }
    });
});

function getHeatColor(max, min, splitNumber, axisTickSplitNumber, data) {
    if (data === undefined || data === null) {
        return "#ffffff00";
    }
    let ticksNumber = splitNumber * axisTickSplitNumber;
    let range = max - min;
    let ticksRange = (range / ticksNumber);
    let splitValueCount = Array.apply(null, Array(ticksNumber)).map(function () {
        return 0;
    });
    let baseColor = '#ff0000';
    for (let item of data) {
        let value = item[1];
        if (value === null || value === undefined) {
            continue;
        }
        let index = 0;
        if (value > max) {
            index = splitValueCount.length - 1;
        } else if (value >= min) {
            index = Math.floor((value - min) / ticksRange);
        }
        splitValueCount[index]++;
    }
    let color = [];
    let ticksWidth = ticksRange / range;
    let until = ticksWidth;
    for (let count of splitValueCount) {
        let weight = Math.floor(maxOpacity * count / data.length);
        let opacity = Number(weight).toString(16);
        if (weight < 16) {
            opacity = "0" + opacity;
        }
        color.push([until, baseColor + opacity]);
        until += ticksWidth;
    }
    return color;
}

function getDecimalSeparator() {
    let n = 1.1;
    n = n.toLocaleString(jsLocale).substring(1, 2);
    return n;
}

var noReadingString = "--";
function format(number, digits) {
    if (number === noReadingString) {
        return number;
    }
    number = Number(number);
    let numString = parseFloat(number.toFixed(digits)).toLocaleString(jsLocale);
    let decimalSeparator = getDecimalSeparator();
    if (digits > 0 && !numString.includes(decimalSeparator)) {
        numString += decimalSeparator;
        for (let i = 0; i < digits; i++) {
            numString += "0";
        }
    }
    return numString;
}
