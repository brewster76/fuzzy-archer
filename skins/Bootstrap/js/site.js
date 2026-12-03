const AVG = "avg";
const SUM = "sum";

let weewxData;
let weewxDataUrl = "weewxData.json?t=";
let stationInfoDataUrl = "reportData.json?t=";
let tsJsonUrl = "ts.json?t=";
let gauges = {};
// browser time of the last archive record found in ts.json (gates the ts.json checks)
let lastAsyncReloadTimestamp = Date.now();
// archive record (ms) of the loaded weewxData.json / reportData.json and the newest one announced by ts.json
let lastGoodStamp = 0;
let reportStamp = 0;
let announcedStamp = 0;
let lastMqttTimestamp = 0;
let archiveIntervalSeconds;
let lang;
let eChartsLocale;
let maxAgeHoursMS;
let intervalData = {};
let stationTimezone = "local";
let liveData = [];
let mqttClients = [];
let tsCheckInFlight = false;
let tsCheckFailedAt = 0;
let lastTsCheckAt = 0;
let weewxReloadInFlight = false;
let reportReloadInFlight = false;
let reloadRetryTimer = null;
let reloadFailures = 0;
let initialLoadTimer = null;
let initialLoadFailures = 0;
const TS_TIMEOUT_MS = 3000;
const TS_RETRY_MS = 15000;
const RELOAD_RETRY_MS = 15000;
const FORCED_CHECK_MIN_GAP_MS = 10000;
const MAX_INITIAL_RETRY_MS = 300000;

/**
 * GET + JSON with timeout. Rejects with a descriptive Error on HTTP errors, network errors,
 * invalid JSON or timeout (err.name === "AbortError" / "TimeoutError"); callers must catch.
 */
async function fetchJson(url, timeoutMs, cacheMode) {
    let controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    let timer = controller !== null && timeoutMs ? setTimeout(function () { controller.abort(); }, timeoutMs) : null;
    try {
        let response = await fetch(url, {cache: cacheMode || "no-store", signal: controller !== null ? controller.signal : undefined});
        if (!response.ok) {
            throw new Error("HTTP " + response.status + " " + url);
        }
        let text = await response.text();
        try {
            return JSON.parse(text);
        } catch (err) {
            throw new Error("Invalid JSON " + url + ": " + err.message);
        }
    } finally {
        if (timer !== null) {
            clearTimeout(timer);
        }
    }
}

/** Archive record (ms) of a weewxData.json / reportData.json, null if the file has none (older server). */
function dataStamp(data) {
    let stamp = Number(data && data.lastGoodStamp);
    if (Number.isFinite(stamp) && stamp > 0) {
        return stamp * 1000;
    }
    let liveEnd = Number(data && data.live && data.live.axis ? data.live.axis.end : NaN);
    return Number.isFinite(liveEnd) && liveEnd > 0 ? liveEnd * 1000 : null;
}

/** Loads weewxData.json once; retried with growing delay until it succeeds. */
function initialLoad() {
    initialLoadTimer = null;
    fetchJson(weewxDataUrl + Date.now()).then(initWeewxData).catch(function (err) {
        console.error("Loading weewxData.json failed:", err);
        let delay = Math.min(TS_RETRY_MS * Math.pow(2, initialLoadFailures++), MAX_INITIAL_RETRY_MS);
        initialLoadTimer = setTimeout(initialLoad, delay);
    });
}

function initWeewxData(serverData) {
    weewxData = serverData;
    archiveIntervalSeconds = Number(weewxData.config.archive_interval);
    stationTimezone = weewxData.config.station_timezone === undefined ? "local" : weewxData.config.station_timezone;
    lang = locale.split("_")[0];
    eChartsLocale = lang.toUpperCase();
    maxAgeHoursMS = weewxData.config.timespan * 3600000;
    let now = Date.now();
    lastGoodStamp = dataStamp(weewxData) || now;
    announcedStamp = lastGoodStamp;
    // the next record is due one archive interval after the loaded one, not after the page load
    lastAsyncReloadTimestamp = Math.min(now, Math.max(lastGoodStamp, now - archiveIntervalSeconds * 1000));

    if (weewxData.config.MQTT !== undefined && weewxData.config.MQTT.connections !== undefined) {
        for (let connectionId of Object.keys(weewxData.config.MQTT.connections)) {
            let connection = weewxData.config.MQTT.connections[connectionId];
            if (connection.topics === undefined) {
                console.log(`Configuration error: No topics defined for client with id "${connectionId}", check skin's MQTT configuration!`);
                continue;
            }
            let mqttConnection = connection.broker_connection;
            let mqttUsername = connection.mqtt_username;
            let mqttPassword = connection.mqtt_password;

            let mqttCredentials;
            if (mqttUsername !== undefined) {
                mqttCredentials = {
                    username: mqttUsername
                };
                if (mqttPassword !== undefined) {
                    mqttCredentials["password"] = mqttPassword;
                }
            }
            // one client per configured connection; mqtt.js reconnects and resubscribes by itself
            let client = mqttCredentials === undefined ? mqtt.connect(mqttConnection) : mqtt.connect(mqttConnection, mqttCredentials);
            client.topics = connection.topics;
            mqttClients.push(client);

            client.subscribe(Object.keys(connection.topics));

            client.on("error", function (err) {
                console.warn(`MQTT client "${connectionId}":`, err && err.message ? err.message : err);
            });

            client.on("message", function (topic, payload) {
                let jPayload = {};
                let topicConfig = this.topics[topic];
                if (topicConfig === undefined || topicConfig.type === undefined) {
                    return;
                }
                if (topicConfig.type.toUpperCase() === "JSON") {
                    try {
                        jPayload = JSON.parse(payload);
                    } catch (err) {
                        log_debug(`MQTT: invalid JSON on topic ${topic}`);
                        return;
                    }
                } else if (topicConfig.type.toLowerCase() === "plain" && topicConfig.payload_key !== undefined) {
                    jPayload[topicConfig.payload_key] = parseFloat(payload);
                } else {
                    return;
                }

                let timestamp;
                if (jPayload.dateTime !== undefined) {
                    timestamp = parseInt(jPayload.dateTime) * 1000;
                    if (Date.now() - timestamp > archiveIntervalSeconds * 1000) {
                        return;
                    }
                } else {
                    timestamp = Date.now();
                }
                checkAsyncReload();
                clearStaleLiveData();
                liveData.push([timestamp, jPayload]);
                updateGaugesAndCharts(timestamp, jPayload);
                lastMqttTimestamp = Math.max(lastMqttTimestamp, timestamp);
                showLastUpdate();
            });
        }
    }
    if (typeof loadGauges === "function") {
        loadGauges();
    }
    loadLiveCharts();
    showLastUpdate();
    // the page may be older or newer than weewxData.json: bring the station info to the loaded record
    reloadReportData();
}

initialLoad();

// close MQTT connections when the page is left; reconnect if restored from the back/forward cache
window.addEventListener("pagehide", function () {
    for (let client of mqttClients) {
        client.end(true);
    }
});
window.addEventListener("pageshow", function (event) {
    if (event.persisted) {
        for (let client of mqttClients) {
            client.reconnect();
        }
        checkAsyncReload(true);
    }
});
document.addEventListener("visibilitychange", function () {
    if (!document.hidden) {
        checkAsyncReload(true);
    }
});
window.addEventListener("online", function () {
    if (weewxData === undefined && initialLoadTimer !== null) {
        clearTimeout(initialLoadTimer);
        initialLoad();
        return;
    }
    checkAsyncReload(true);
});

setInterval(checkAsyncReload, 60000);

function updateGaugesAndCharts(timestamp, jPayload) {
    for (let gaugeId of Object.keys(gauges)) {
        let gauge = gauges[gaugeId];
        let value = convert(gauge.weewxData, getValue(jPayload, gauge.weewxData.payload_key));
        if (!isNaN(value)) {
            setGaugeValue(gauge, value, timestamp);
        }
    }
    if (typeof LiveCharts !== "undefined") {
        LiveCharts.addPayload(timestamp, jPayload);
    }
    updateWindRadar();
}

function loadLiveCharts() {
    if (typeof LiveCharts !== "undefined") {
        LiveCharts.load(weewxData);
    }
}

/** Drops buffered MQTT values covered by the loaded weewxData.json or older than the Live window. */
function clearStaleLiveData() {
    let oldest = maxAgeHoursMS > 0 ? Math.max(lastGoodStamp, Date.now() - maxAgeHoursMS) : lastGoodStamp;
    let index = 0;
    for (let entry of liveData) {
        if (entry[0] > oldest) {
            break;
        }
        index++;
    }
    if (index > 0) {
        liveData = liveData.slice(index);
    }
}

function showLastUpdate() {
    let ms = Math.max(lastGoodStamp, lastMqttTimestamp);
    let lastUpdate = document.getElementById("lastUpdate");
    if (lastUpdate !== null && ms > 0) {
        lastUpdate.innerHTML = formatDateTime(new Date(ms), stationTimezone);
    }
}

function setGaugeValue(gauge, value, timestamp) {
    let option = gauge.getOption();
    let valueSeries = option.series[0];
    addValue(gauge.weewxData.dataset, value, timestamp);
    if (option.series[1] !== undefined) {
        option.series[1].axisLine.lineStyle.color = getHeatColor(valueSeries.max, valueSeries.min, valueSeries.splitNumber, valueSeries.axisTick.splitNumber, gauge.weewxData.dataset.data);
    }
    gauge.setOption(option);
    updateGaugeValue(value, gauge);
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

function addValue(dataset, value, timestamp) {
    let type = dataset.weewxColumn;
    let intervalStart = getIntervalStart(timestamp, archiveIntervalSeconds * 1000);
    let data = dataset.data;

    let currentIntervalData = getIntervalData(type, intervalStart);
    if (type === "windSpeed") {
        //some stations update windSpeed more often than gust: if current speed > gust, update gust, but only for current gauge value
        //other values will be updated when regular message arrives
        let windGustGauge = gauges.windGustGauge;
        if (windGustGauge !== undefined && value > windGustGauge.getOption().series[0].data[0].value) {
            setGaugeValue(windGustGauge, value, timestamp);
        }
    }
    currentIntervalData.values.push(value);
    if (data.length > 0 && data[data.length - 1][0] > intervalStart) {
        data.pop();
        value = getIntervalValue(type, currentIntervalData, value);
    }
    data.push([timestamp, value]);
    rotateData(dataset.data);
}

function getIntervalData(type, intervalStart) {
    if (intervalData[type] === undefined || intervalData[type].startTime !== intervalStart) {
        let currentIntervalData = {
            startTime: intervalStart,
            values: []
        };
        intervalData[type] = currentIntervalData;
        return currentIntervalData;
    } else {
        return intervalData[type];
    }
}

function getIntervalValue(type, currentIntervalData, value) {
    if (type === "windGust") {
        return getMaxIntervalValue(currentIntervalData, value);
    }
    if (type === "windDir" && intervalData.windSpeed !== undefined) {
        return calcWindDir(currentIntervalData, intervalData.windSpeed);
    }
    return getAverageIntervalValue(currentIntervalData, value);
}

function getMaxIntervalValue(currentIntervalData, value) {
    let max = value;
    for (let aValue of currentIntervalData.values) {
        if (aValue > max) {
            max = aValue;
        }
    }
    return max;
}

function getAverageIntervalValue(currentIntervalData, value) {
    let sum = value;
    for (let aValue of currentIntervalData.values) {
        value += aValue;
    }
    return value / (currentIntervalData.values.length + 1);
}

function setAggregatedChartEntry(value, timestamp, aggregateInterval, data, aggregateType, decimals) {
    if (value === null || value === undefined) {
        return;
    }
    let duration = aggregateInterval * 1000;
    let intervalStart = getIntervalStart(timestamp, duration) + duration / 2;
    if (data.length > 0 && data[data.length - 1][0] === intervalStart) {
        let aggregatedValue;
        if (aggregateType === AVG) {
            let valueCount = data[data.length - 1][2];
            aggregatedValue = (Number.parseFloat(data[data.length - 1][1]) * valueCount + value) / (valueCount + 1);
        } else {
            aggregatedValue = Number.parseFloat(data[data.length - 1][1]) + value;
        }
        data[data.length - 1][1] = round(aggregatedValue, decimals + 1);
        data[data.length - 1][2]++;
    } else {
        data.push([intervalStart, value, 1]);
    }
}

function rotateData(data) {
    if (data === undefined || data[0] === undefined || data[0][0] === undefined) {
        return;
    }
    while (data.length > 0 && data[0][0] < Date.now() - maxAgeHoursMS) {
        data.shift();
    }
}

function calculateDewpoint(temp, humidity) {
    humidity = Number.parseFloat(humidity) / 100;
    temp = Number.parseFloat(temp);
    if (temp > 0) {
        return 243.12 * ((17.62 * temp) / (243.12 + temp) + Math.log(humidity)) / ((17.62 * 243.12) / (243.12 + temp) - Math.log(humidity));
    }
    return 272.62 * ((22.46 * temp) / (272.62 + temp) + Math.log(humidity)) / ((22.46 * 272.62) / (272.62 + temp) - Math.log(humidity));
}

function getIntervalStart(timestamp, duration) {
    return Math.floor((+timestamp) / (+duration)) * (+duration)
}

function calcWindDir(windDirIntervaldata, windSpeedIntervaldata) {
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < windSpeedIntervaldata.values.length; i++) {
        let windSpeed = windSpeedIntervaldata.values[i];
        if (windSpeed > 0) {
            let windDir = (windDirIntervaldata.values[i]) * Math.PI / 180;
            sumX += Math.cos(windDir) * windSpeed;
            sumY += Math.sin(windDir) * windSpeed;
        }
    }
    let offset = 0;
    if (sumX.toFixed(3) === "0.000" && sumY.toFixed(3) === "0.000") { //no windDir, toFixed because of Number precision
        return NaN;
    } else if (sumX >= 0) {
        if (sumY < 0) {
            offset = 360;
        }
    } else {
        offset = 180;
    }
    return (Math.atan(sumY / sumX) * 180 / Math.PI) + offset;
}

function formatDateTime(timestamp, timezone='local', format=luxon.DateTime.DATETIME_SHORT_WITH_SECONDS) {
    // for formatting hints see https://github.com/moment/luxon/blob/master/docs/formatting.md
    // luxon.DateTime.DATETIME_SHORT_WITH_SECONDS = "10/14/1983, 1:30:23 PM" (locale=en-US)
    return formatLuxon(timestamp, timezone, format);
}

function formatDate(timestamp, timezone='local', format=luxon.DateTime.DATE_SHORT) {
    // for formatting hints see https://github.com/moment/luxon/blob/master/docs/formatting.md
    // luxon.DateTime.DATE_SHORT = "10/14/1983" (locale=en-US)
    return formatLuxon(timestamp, timezone, format);
}

function formatTime(timestamp, timezone='local', format=luxon.DateTime.TIME_SIMPLE) {
    // for formatting hints see https://github.com/moment/luxon/blob/master/docs/formatting.md
    // luxon.DateTime.TIME_SIMPLE = "1:30 PM" (locale=en-US)
    return formatLuxon(timestamp, timezone, format);
}

function formatLuxon(timestamp, timezone, format) {
    // Timestamp maybe seconds, maybe date object so create Luxon date via JSDate
    let luxonDate = new luxon.DateTime.fromJSDate(new Date(timestamp), {zone: timezone, locale: jsLocale});
    return luxonDate.toLocaleString(format);
}

/**
 * Checks ts.json (tiny, never cached) for a newer archive record and reloads the report data.
 * Never blocks rendering: one request at a time, 3 s timeout, failures only delay the next check
 * (60 s interval / next MQTT message, at the earliest TS_RETRY_MS later).
 * force: check even if the next record is not due yet (page shown again, back online).
 */
function checkAsyncReload(force) {
    if (weewxData === undefined || !archiveIntervalSeconds) {
        return;
    }
    let now = Date.now();
    log_debug(`async reload due in ${Math.round(archiveIntervalSeconds - (now - lastAsyncReloadTimestamp) / 1000)} seconds.`);
    let due = now - lastAsyncReloadTimestamp > archiveIntervalSeconds * 1000;
    if ((!due && !(force === true && now - lastTsCheckAt >= FORCED_CHECK_MIN_GAP_MS))
            || tsCheckInFlight || now - tsCheckFailedAt < TS_RETRY_MS) {
        return;
    }
    tsCheckInFlight = true;
    lastTsCheckAt = now;
    fetchJson(tsJsonUrl + Date.now(), TS_TIMEOUT_MS).then(function (serverData) {
        let stamp = Number.parseInt(serverData && serverData.lastGoodStamp) * 1000;
        if (stamp > announcedStamp) {
            announcedStamp = stamp;
            let checked = Date.now();
            // next check one archive interval after this record (clamped against clock skew)
            lastAsyncReloadTimestamp = Math.min(checked, Math.max(stamp, checked - archiveIntervalSeconds * 1000));
            reloadFailures = 0;
            clearTimeout(reloadRetryTimer);
            reloadRetryTimer = null;
            reloadPending();
        }
    }).catch(function (err) {
        tsCheckFailedAt = Date.now();
        let reason = err && err.name === "AbortError" ? `timeout after ${TS_TIMEOUT_MS} ms` : (err && err.message ? err.message : err);
        console.warn("ts.json check failed, retrying later:", reason);
    }).finally(function () {
        tsCheckInFlight = false;
    });
}

/** Reloads every file that is older than the record announced by ts.json. */
function reloadPending() {
    if (lastGoodStamp < announcedStamp) {
        reloadWeewxData();
    }
    if (reportStamp < announcedStamp) {
        reloadReportData();
    }
}

/**
 * A reload failed or returned an older file (e.g. ts.json written / uploaded before the other files):
 * retry with growing delay, at most one archive interval, until the announced record is loaded.
 */
function afterReload() {
    if (weewxReloadInFlight || reportReloadInFlight) {
        return;
    }
    if (lastGoodStamp >= announcedStamp && reportStamp >= announcedStamp) {
        reloadFailures = 0;
        return;
    }
    if (reloadRetryTimer === null) {
        let delay = Math.min(RELOAD_RETRY_MS * Math.pow(2, reloadFailures++), archiveIntervalSeconds * 1000);
        reloadRetryTimer = setTimeout(function () {
            reloadRetryTimer = null;
            reloadPending();
        }, delay);
    }
}

function reloadWeewxData() {
    if (weewxReloadInFlight) {
        return;
    }
    weewxReloadInFlight = true;
    fetchJson(weewxDataUrl + Date.now()).then(function (serverData) {
        // without a stamp (older server) the file is taken as the announced record
        let stamp = dataStamp(serverData) || announcedStamp;
        if (stamp <= lastGoodStamp) {
            log_debug("weewxData.json is not newer than the loaded data, retrying later");
            return;
        }
        weewxData = serverData;
        lastGoodStamp = stamp;
        if (typeof loadGauges === "function") {
            loadGauges();
        }
        loadLiveCharts();
        appendLiveData();
        showLastUpdate();
    }).catch(function (err) {
        console.warn("Reloading weewxData.json failed:", err);
    }).finally(function () {
        weewxReloadInFlight = false;
        afterReload();
    });
}

function reloadReportData() {
    if (reportReloadInFlight) {
        return;
    }
    reportReloadInFlight = true;
    fetchJson(stationInfoDataUrl + Date.now()).then(function (reportData) {
        let stamp = dataStamp(reportData) || announcedStamp;
        if (stamp <= reportStamp) {
            log_debug("reportData.json is not newer than the loaded data, retrying later");
            return;
        }
        reportStamp = stamp;
        if (typeof updateFunctions !== "undefined") {
            for (let aFunction of updateFunctions) {
                aFunction(reportData);
            }
            refreshStationInfoRows();
        }
    }).catch(function (err) {
        console.warn("Reloading reportData.json failed:", err);
    }).finally(function () {
        reportReloadInFlight = false;
        afterReload();
    });
}
function appendLiveData() {
    clearStaleLiveData();
    for (let dataItem of liveData) {
        updateGaugesAndCharts(dataItem[0], dataItem[1]);
    }
}

function getValue(obj, path) {
    if (path === undefined) {
        return;
    }
    let pathArray = path.split(".");
    let value = obj;
    for (let i = 0; i < pathArray.length; i++) {
        if (value !== undefined && value[pathArray[i]] !== undefined) {
            value = value[pathArray[i]];
        }
    }
    return value;
}

function log_debug(message) {
    if (weewxData !== undefined && weewxData.config !== undefined && weewxData.config.debug_front_end !== undefined
            && "true" === String(weewxData.config.debug_front_end).toLowerCase()) {
        console.log(message);
    }
}

function setInnerHTML(element, value) {
    if (element !== null && element !== undefined && value !== null && value !== undefined) {
        element.innerHTML = value;
    }
}

// Shows a station info value, or hides every element tagged data-station-info-for=id if it is not valid.
function setStationInfoValue(id, value) {
    let element = document.getElementById(id);
    if (element === null) {
        return;
    }
    let valid = value !== null && value !== undefined && String(value).trim() !== "";
    if (valid) {
        element.innerHTML = value;
    }
    for (let item of document.querySelectorAll('[data-station-info-for="' + id + '"]')) {
        item.classList.toggle("d-none", !valid);
    }
}

// Hides station info rows whose values are all hidden.
function refreshStationInfoRows() {
    for (let row of document.querySelectorAll("[data-station-info-row]")) {
        let items = row.querySelectorAll("[data-station-info-for]");
        if (items.length === 0) {
            continue;
        }
        row.classList.remove("d-none");
        let anyVisible = Array.from(items).some(function (item) {
            for (let node = item; node !== null && node !== row; node = node.parentElement) {
                if (node.classList.contains("d-none")) {
                    return false;
                }
            }
            return true;
        });
        row.classList.toggle("d-none", !anyVisible);
    }
}

function aggregate(data, aggregateInterval, aggregateType, decimals) {
    if (aggregateInterval === undefined || aggregateType === undefined) {
        return data;
    }
    let aggregatedData = [];
    if (data !== null && data !== undefined) {
        //timestamp needs to be shifted one archive_interval to show the readings in the correct time window
        let shiftInterval = Number(weewxData.config.archive_interval) * 1000;
        for (let entry of data) {
            if (entry[1] !== undefined) {
                setAggregatedChartEntry(entry[1], entry[0] - shiftInterval, aggregateInterval, aggregatedData, aggregateType, decimals);
            }
        }
    }
    return aggregatedData;
}
