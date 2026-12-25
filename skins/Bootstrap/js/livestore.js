/*
 * Shared data of the Live charts and the gauges: the rolling window of weewxData.live (LiveCore state,
 * database units), extended by MQTT values. Each observation exists once, whether a Live chart, a gauge or
 * both use it. Listeners (subscribe) get {type: "load", timestampMs} after load() and
 * {type: "values", keys, changed, timestampMs} after addPayload(); during hold() they get one merged event
 * at the final release().
 */
const LiveStore = (function () {
    "use strict";
    const core = LiveCore;
    const listeners = [];
    const warnedConversions = {};
    let state = null;
    let sources = {};
    let data = null;
    let holds = 0;
    let held = null;

    function stationZone() {
        let tz = data && data.config ? data.config.station_timezone : undefined;
        if (tz === undefined || tz === null || tz === "" || tz === "local") {
            return "local";
        }
        return /^[+-]\d{1,2}(:\d{2})?$/.test(tz) ? "UTC" + tz : tz;
    }

    /** Local day (start, end] (s) containing t: daily min/max markers. */
    function dayBounds(t) {
        let start = luxon.DateTime.fromSeconds(t - 1, {zone: stationZone()}).startOf("day");
        return [start.toSeconds(), start.plus({days: 1}).toSeconds()];
    }

    function canConvert(from, to) {
        let key = from + "_To_" + to;
        if (typeof window[key] === "function") {
            return true;
        }
        if (!warnedConversions[key]) {
            warnedConversions[key] = true;
            console.log("live data: no unit conversion " + key);
        }
        return false;
    }

    /** Value converted between units; unchanged if there is no conversion function. */
    function convert(value, from, to) {
        if (from === undefined || from === null || from === "" || to === undefined || to === null || to === ""
                || from === to || !Number.isFinite(value)) {
            return value;
        }
        let fn = window[from + "_To_" + to];
        return typeof fn === "function" ? fn(value) : value;
    }

    function env() {
        let groups = data && data.units && data.units.Groups ? data.units.Groups : {};
        return {
            canConvert: function (from, to) {
                // detection probes units silently; only conversions actually needed are reported
                return typeof window[from + "_To_" + to] === "function";
            },
            convert: function (value, from, to) {
                return canConvert(from, to) ? convert(value, from, to) : value;
            },
            sourceUnits: data && data.source_unit_system ? data.source_unit_system : {},
            targetUnit: function (group) { return group ? groups[group] : undefined; },
            compile: function (text) { return new Function("return " + text)(); },
        };
    }

    function notify(event) {
        if (holds > 0) {
            holdEvent(event);
            return;
        }
        for (let listener of listeners) {
            try {
                listener(event);
            } catch (err) {
                console.log("live data: listener failed", err);
            }
        }
    }

    /** Merges the events of a hold into one: a load (listeners rebuild everything) wins over values. */
    function holdEvent(event) {
        if (held === null) {
            held = {load: false, keys: new Set(), changed: false, timestampMs: 0};
        }
        if (event.type === "load") {
            held.load = true;
        } else {
            for (let key of event.keys) {
                held.keys.add(key);
            }
            held.changed = held.changed || event.changed;
            held.timestampMs = Math.max(held.timestampMs, event.timestampMs || 0);
        }
    }

    /**
     * Holds back notifications until the matching release() (holds nest), so that a server reload plus the
     * MQTT values received meanwhile cause one redraw. Listeners can check held() to defer their own
     * redraws, e.g. timers while the page is hidden.
     */
    function hold() {
        holds++;
    }

    /** Ends a hold; the last release sends the merged events: one "load", otherwise one "values" event. */
    function release() {
        if (holds === 0) {
            return;
        }
        holds--;
        if (holds > 0) {
            return;
        }
        let event = held;
        held = null;
        if (event !== null && event.load) {
            notify({type: "load", timestampMs: event.timestampMs});
        } else {
            notify({type: "values", keys: event !== null ? Array.from(event.keys) : [],
                changed: event !== null && event.changed, timestampMs: event !== null ? event.timestampMs : 0,
                released: true});
        }
    }

    /** (Re)loads the server window; called with every weewxData.json. */
    function load(serverData) {
        let previous = state;
        data = serverData || null;
        if (data === null || !data.live || !data.config) {
            state = null;
            sources = {};
            notify({type: "load"});
            return;
        }
        state = core.createState(data.live, {
            archiveInterval: data.config.archive_interval,
            timespan: Number(data.config.timespan || 24) * 3600,
            chartsConfig: data.period_charts || null,
        });
        if (previous !== null) {
            // the needle keeps the newest MQTT value across reloads
            for (let key of Object.keys(state.obs)) {
                let before = previous.obs[key];
                if (before && before.latest && before.latest.ts > state.serverEnd) {
                    state.obs[key].latest = before.latest;
                }
            }
        }
        sources = core.payloadSources(state, data.gauges);
        for (let message of core.payloadConflicts(state, data.gauges)) {
            console.warn("live data: " + message);
        }
        notify({type: "load"});
    }

    /** Adds the values of one MQTT payload (timestamp in ms); returns the keys of the updated observations. */
    function addPayload(timestampMs, payload) {
        if (state === null) {
            return [];
        }
        let ts = timestampMs / 1000;
        let values = core.payloadValues(state, sources, payload, env());
        let keys = Object.keys(values);
        let changed = false;
        for (let key of keys) {
            let obs = state.obs[key];
            let opts = {dayBounds: dayBounds};
            if (obs.dataType === "windDir") {
                opts.weight = values[obs.binding + "/windSpeed"];
            }
            changed = core.addValue(state, key, ts, values[key], opts) || changed;
        }
        if (keys.length > 0) {
            core.prune(state, Date.now());
            notify({type: "values", keys: keys, changed: changed, timestampMs: timestampMs});
        }
        return keys;
    }

    function observation(key) {
        return state !== null && key ? state.obs[key] : undefined;
    }

    /** Newest MQTT value (database unit) of an observation, null if none arrived. */
    function latest(key) {
        let obs = observation(key);
        if (obs === undefined) {
            return null;
        }
        return obs.latest !== null ? obs.latest.value : null;
    }

    /** Gauge data [[end (ms), value (database unit)], ...]; see LiveCore.gaugeSeries. */
    function gaugeSeries(key, opts) {
        if (state === null) {
            return [];
        }
        return core.gaugeSeries(state, key, Date.now(), opts).map(function (p) { return [p[0] * 1000, p[1]]; });
    }

    /** Records of the rolling window [[end (ms), value (database unit)], ...] (wind radar). */
    function records(key) {
        return gaugeSeries(key);
    }

    return {
        load: load,
        addPayload: addPayload,
        subscribe: function (listener) { listeners.push(listener); },
        hold: hold,
        release: release,
        held: function () { return holds > 0; },
        state: function () { return state; },
        observation: observation,
        latest: latest,
        gaugeSeries: gaugeSeries,
        records: records,
        convert: function (value, from, to) {
            return from && to && from !== to && canConvert(from, to) ? convert(value, from, to) : value;
        },
    };
}());
