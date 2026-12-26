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
let pendingGaugeKeys = new Set();
let gaugeUpdateScheduled = false;
let lastGaugeUpdateAt = 0;
// page hidden / resuming: MQTT values are buffered in pausedData instead of being applied
let livePaused = false;
let resumeInProgress = false;
let pausedData = [];
// server data was loaded while paused: finishResume() rebuilds the gauges
let gaugesStale = false;
let tsCheckPromise = null;
let weewxReloadPromise = null;
let reportReloadPromise = null;
const TS_TIMEOUT_MS = 3000;
// a request hanging after the page was in the background (dead connection) must not block all later reloads
const DATA_TIMEOUT_MS = 30000;
const TS_RETRY_MS = 15000;
const RELOAD_RETRY_MS = 15000;
const FORCED_CHECK_MIN_GAP_MS = 10000;
const MAX_INITIAL_RETRY_MS = 300000;
const GAUGE_UPDATE_MIN_GAP_MS = 500;
const RESUME_MAX_WAIT_MS = 3000;
const PAUSED_TRIM_EVERY = 500;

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
    } catch (err) {
        if (err && err.name === "AbortError") {
            let timeout = new Error("timeout after " + timeoutMs + " ms " + url);
            timeout.name = "AbortError";
            throw timeout;
        }
        throw err;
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
    fetchJson(weewxDataUrl + Date.now(), DATA_TIMEOUT_MS).then(initWeewxData).catch(function (err) {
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
                DebugLog.count("mqtt");
                DebugLog.count("mqttBytes", payload ? payload.length : 0);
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
                if (livePaused) {
                    // page hidden or resuming: applied after the check for newer server data
                    DebugLog.count("mqttBuffered");
                    bufferPausedValue(timestamp, jPayload);
                    return;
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
    loadLiveData();
    showLastUpdate();
    // the page may be older or newer than weewxData.json: bring the station info to the loaded record
    reloadReportData();
}

initialLoad();

// close MQTT connections when the page is left; reconnect if restored from the back/forward cache
window.addEventListener("pagehide", function () {
    pauseLive();
    for (let client of mqttClients) {
        client.end(true);
    }
});
window.addEventListener("pageshow", function (event) {
    if (event.persisted) {
        for (let client of mqttClients) {
            client.reconnect();
        }
        resumeLive();
    }
});
document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
        pauseLive();
    } else {
        resumeLive();
    }
});
window.addEventListener("online", function () {
    if (weewxData === undefined && initialLoadTimer !== null) {
        clearTimeout(initialLoadTimer);
        initialLoad();
        return;
    }
    if (!livePaused) {
        checkAsyncReload(true);
    }
});
if (document.hidden) {
    pauseLive();
}

setInterval(function () {
    if (!livePaused) {
        checkAsyncReload();
    }
}, 60000);

/**
 * Page hidden: MQTT values are only buffered, gauges and Live charts are not updated (LiveStore hold).
 * Mobile browsers freeze hidden pages and deliver the queued MQTT messages at once when the page is shown.
 */
function pauseLive() {
    if (livePaused) {
        return;
    }
    livePaused = true;
    DebugLog.log("live", "pause");
    LiveStore.hold();
}

/**
 * Page shown again: first loads newer server data (ts.json, then weewxData.json, at most
 * RESUME_MAX_WAIT_MS), then applies the buffered MQTT values newer than that data, then redraws once.
 */
function resumeLive() {
    if (!livePaused || resumeInProgress) {
        return;
    }
    resumeInProgress = true;
    let resumeStart = Date.now();
    DebugLog.log("live", "resume: checking server data, " + pausedData.length + " MQTT values buffered");
    let finished = false;
    let finish = function () {
        if (finished) {
            return;
        }
        finished = true;
        clearTimeout(timer);
        resumeInProgress = false;
        DebugLog.log("live", "resume: server check done after " + (Date.now() - resumeStart) + " ms");
        DebugLog.time("finishResume", finishResume);
    };
    let timer = setTimeout(finish, RESUME_MAX_WAIT_MS);
    checkAsyncReload(true).then(finish, finish);
}

function finishResume() {
    if (!livePaused || document.hidden) {
        return;   // hidden again meanwhile: the next visibilitychange resumes
    }
    let buffered = pausedData.filter(function (entry) { return entry[0] > lastGoodStamp; });
    DebugLog.log("live", "resume: applying " + buffered.length + " of " + pausedData.length + " buffered MQTT values");
    pausedData = [];
    for (let entry of buffered) {
        liveData.push(entry);
        LiveStore.addPayload(entry[0], entry[1]);
        lastMqttTimestamp = Math.max(lastMqttTimestamp, entry[0]);
    }
    clearStaleLiveData();
    livePaused = false;
    if (gaugesStale || buffered.length > 0) {
        gaugesStale = false;
        pendingGaugeKeys.clear();
        if (weewxData !== undefined && typeof loadGauges === "function") {
            DebugLog.time("loadGauges", loadGauges);
        }
    } else if (pendingGaugeKeys.size > 0) {
        scheduleGaugeUpdate();
    }
    showLastUpdate();
    DebugLog.time("liveRelease", LiveStore.release);
}

/** Buffers an MQTT value while paused, dropping values the server data or the Live window already left. */
function bufferPausedValue(timestamp, jPayload) {
    pausedData.push([timestamp, jPayload]);
    if (pausedData.length % PAUSED_TRIM_EVERY === 0) {
        let oldest = maxAgeHoursMS > 0 ? Math.max(lastGoodStamp, Date.now() - maxAgeHoursMS) : lastGoodStamp;
        pausedData = pausedData.filter(function (entry) { return entry[0] > oldest; });
    }
}

function updateGaugesAndCharts(timestamp, jPayload) {
    let keys = LiveStore.addPayload(timestamp, jPayload);
    if (keys.length > 0 && typeof updateGauges === "function") {
        for (let key of keys) {
            pendingGaugeKeys.add(key);
        }
        scheduleGaugeUpdate();
    }
}

/**
 * Redraws gauges and wind radar for all values received since the last redraw, at most every
 * GAUGE_UPDATE_MIN_GAP_MS and only in an animation frame: a burst of MQTT messages (e.g. queued while the
 * page was in the background, or replayed after a reload) costs one redraw instead of one per message,
 * and hidden pages do not redraw at all.
 */
function scheduleGaugeUpdate() {
    if (gaugeUpdateScheduled) {
        return;
    }
    gaugeUpdateScheduled = true;
    let wait = Math.max(0, lastGaugeUpdateAt + GAUGE_UPDATE_MIN_GAP_MS - Date.now());
    setTimeout(function () {
        window.requestAnimationFrame(flushGaugeUpdate);
    }, wait);
}

function flushGaugeUpdate() {
    gaugeUpdateScheduled = false;
    if (livePaused) {
        return;   // finishResume() redraws the gauges
    }
    lastGaugeUpdateAt = Date.now();
    let keys = Array.from(pendingGaugeKeys);
    pendingGaugeKeys.clear();
    if (keys.length > 0) {
        DebugLog.time("gauges", function () { updateGauges(keys); });
        DebugLog.time("windRadar", updateWindRadar);
    }
}

/**
 * Loads weewxData plus the buffered MQTT values newer than it into the shared Live data with a single
 * notification (the Live charts render once), then the gauges. While paused, finishResume() draws.
 */
function loadLiveData() {
    DebugLog.log("live", "loading server data + " + liveData.length + " MQTT values");
    clearStaleLiveData();
    LiveStore.hold();
    try {
        DebugLog.time("liveStoreLoad", function () {
            LiveStore.load(weewxData);
            for (let entry of liveData) {
                LiveStore.addPayload(entry[0], entry[1]);
            }
        });
    } finally {
        DebugLog.time("liveRelease", LiveStore.release);
    }
    if (livePaused) {
        gaugesStale = true;
        return;
    }
    pendingGaugeKeys.clear();
    if (typeof loadGauges === "function") {
        DebugLog.time("loadGauges", loadGauges);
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

function calculateDewpoint(temp, humidity) {
    humidity = Number.parseFloat(humidity) / 100;
    temp = Number.parseFloat(temp);
    if (temp > 0) {
        return 243.12 * ((17.62 * temp) / (243.12 + temp) + Math.log(humidity)) / ((17.62 * 243.12) / (243.12 + temp) - Math.log(humidity));
    }
    return 272.62 * ((22.46 * temp) / (272.62 + temp) + Math.log(humidity)) / ((22.46 * 272.62) / (272.62 + temp) - Math.log(humidity));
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
 * Returns a promise that always resolves, once the check and the reloads it started are done.
 */
function checkAsyncReload(force) {
    if (weewxData === undefined || !archiveIntervalSeconds) {
        return Promise.resolve();
    }
    if (tsCheckInFlight) {
        return tsCheckPromise;
    }
    let now = Date.now();
    log_debug(`async reload due in ${Math.round(archiveIntervalSeconds - (now - lastAsyncReloadTimestamp) / 1000)} seconds.`);
    let due = now - lastAsyncReloadTimestamp > archiveIntervalSeconds * 1000;
    if ((!due && !(force === true && now - lastTsCheckAt >= FORCED_CHECK_MIN_GAP_MS))
        || now - tsCheckFailedAt < TS_RETRY_MS) {
        return weewxReloadPromise || Promise.resolve();
    }
    tsCheckInFlight = true;
    lastTsCheckAt = now;
    tsCheckPromise = fetchJson(tsJsonUrl + Date.now(), TS_TIMEOUT_MS).then(function (serverData) {
        let stamp = Number.parseInt(serverData && serverData.lastGoodStamp) * 1000;
        if (stamp > announcedStamp) {
            announcedStamp = stamp;
            let checked = Date.now();
            // next check one archive interval after this record (clamped against clock skew)
            lastAsyncReloadTimestamp = Math.min(checked, Math.max(stamp, checked - archiveIntervalSeconds * 1000));
            reloadFailures = 0;
            clearTimeout(reloadRetryTimer);
            reloadRetryTimer = null;
            return reloadPending();
        }
        return weewxReloadPromise;
    }).catch(function (err) {
        tsCheckFailedAt = Date.now();
        let reason = err && err.name === "AbortError" ? `timeout after ${TS_TIMEOUT_MS} ms` : (err && err.message ? err.message : err);
        DebugLog.log("net", "ts.json check failed: " + reason);
        console.warn("ts.json check failed, retrying later:", reason);
    }).finally(function () {
        tsCheckInFlight = false;
        tsCheckPromise = null;
    });
    return tsCheckPromise;
}

/** Reloads every file that is older than the record announced by ts.json; resolves when both are done. */
function reloadPending() {
    let reloads = [];
    if (lastGoodStamp < announcedStamp) {
        reloads.push(reloadWeewxData());
    }
    if (reportStamp < announcedStamp) {
        reloads.push(reloadReportData());
    }
    return Promise.all(reloads);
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

/** Reloads weewxData.json; the returned promise always resolves (after the data was applied). */
function reloadWeewxData() {
    if (weewxReloadInFlight) {
        return weewxReloadPromise;
    }
    weewxReloadInFlight = true;
    let fetchStart = Date.now();
    weewxReloadPromise = fetchJson(weewxDataUrl + Date.now(), DATA_TIMEOUT_MS).then(function (serverData) {
        DebugLog.log("net", "weewxData.json loaded in " + (Date.now() - fetchStart) + " ms");
        // without a stamp (older server) the file is taken as the announced record
        let stamp = dataStamp(serverData) || announcedStamp;
        if (stamp <= lastGoodStamp) {
            log_debug("weewxData.json is not newer than the loaded data, retrying later");
            return;
        }
        weewxData = serverData;
        lastGoodStamp = stamp;
        loadLiveData();
        showLastUpdate();
    }).catch(function (err) {
        DebugLog.log("net", "weewxData.json reload failed: " + (err && err.message ? err.message : err));
        console.warn("Reloading weewxData.json failed:", err);
    }).finally(function () {
        weewxReloadInFlight = false;
        weewxReloadPromise = null;
        afterReload();
    });
    return weewxReloadPromise;
}

/** Reloads reportData.json; the returned promise always resolves. */
function reloadReportData() {
    if (reportReloadInFlight) {
        return reportReloadPromise;
    }
    reportReloadInFlight = true;
    reportReloadPromise = fetchJson(stationInfoDataUrl + Date.now(), DATA_TIMEOUT_MS).then(function (reportData) {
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
        DebugLog.log("net", "reportData.json reload failed: " + (err && err.message ? err.message : err));
        console.warn("Reloading reportData.json failed:", err);
    }).finally(function () {
        reportReloadInFlight = false;
        reportReloadPromise = null;
        afterReload();
    });
    return reportReloadPromise;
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