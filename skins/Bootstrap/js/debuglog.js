/**
 * Front-end diagnostics for freezes on mobile devices, enabled per browser with ?debug=1 (?debug=0 disables).
 * Records main-thread stalls, long tasks / long animation frames (with script attribution where supported),
 * timings of renders and reloads, MQTT message rates, memory, errors and page visibility changes into a
 * ring buffer in localStorage, so the log survives a frozen or killed tab. A "Debug" button shows the log.
 * Without debug mode every function is a no-op.
 */
const DebugLog = (function () {
    const ENABLE_KEY = "fuzzyArcherDebug";
    const LOG_KEY = "fuzzyArcherDebugLog";
    const MAX_ENTRIES = 3000;
    const FLUSH_MS = 3000;
    const SUMMARY_MS = 10000;
    const HEARTBEAT_MS = 1000;
    const STALL_MS = 2000;
    const LONG_FRAME_MS = 200;

    function storage() {
        try {
            return window.localStorage;
        } catch (err) {
            return null;
        }
    }

    function readEnabled() {
        let store = storage();
        let match = /[?&]debug=([^&#]*)/.exec(window.location.search);
        if (match !== null) {
            let on = match[1] === "1" || match[1] === "true";
            if (store !== null) {
                try {
                    if (on) {
                        store.setItem(ENABLE_KEY, "1");
                    } else {
                        store.removeItem(ENABLE_KEY);
                    }
                } catch (err) {
                    // storage full / disabled: debug mode only for this page
                }
            }
            return on;
        }
        return store !== null && store.getItem(ENABLE_KEY) === "1";
    }

    const enabled = typeof window !== "undefined" && readEnabled();
    let entries = [];
    let dirty = false;
    let counters = {};
    let timings = {};

    function stamp(ms) {
        let d = new Date(ms === undefined ? Date.now() : ms);
        let pad = function (n, w) { return String(n).padStart(w || 2, "0"); };
        return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()) + "." + pad(d.getMilliseconds(), 3);
    }

    function log(type, text) {
        if (!enabled) {
            return;
        }
        entries.push(stamp() + " " + type + (text === undefined || text === "" ? "" : " " + text));
        if (entries.length > MAX_ENTRIES) {
            entries.splice(0, entries.length - MAX_ENTRIES);
        }
        dirty = true;
    }

    function flush() {
        let store = storage();
        if (!enabled || !dirty || store === null) {
            return;
        }
        dirty = false;
        try {
            store.setItem(LOG_KEY, JSON.stringify(entries));
        } catch (err) {
            entries.splice(0, Math.floor(entries.length / 2));   // quota exceeded: keep the newer half
            try {
                store.setItem(LOG_KEY, JSON.stringify(entries));
            } catch (err2) {
                // give up for this flush
            }
        }
    }

    function count(name, amount) {
        if (enabled) {
            counters[name] = (counters[name] || 0) + (amount === undefined ? 1 : amount);
        }
    }

    function addTiming(name, ms) {
        let t = timings[name] || (timings[name] = {n: 0, total: 0, max: 0});
        t.n++;
        t.total += ms;
        t.max = Math.max(t.max, ms);
        if (ms >= LONG_FRAME_MS) {
            log("slow", name + " " + Math.round(ms) + " ms");
        }
    }

    /** Runs fn and records its duration under name; returns the result of fn. */
    function time(name, fn) {
        if (!enabled) {
            return fn();
        }
        let start = performance.now();
        try {
            return fn();
        } finally {
            addTiming(name, performance.now() - start);
        }
    }

    function summary() {
        let parts = [];
        for (let name of Object.keys(counters)) {
            parts.push(name + "=" + counters[name]);
        }
        for (let name of Object.keys(timings)) {
            let t = timings[name];
            parts.push(name + "=" + t.n + "x/" + Math.round(t.total) + "ms(max " + Math.round(t.max) + ")");
        }
        counters = {};
        timings = {};
        let memory = performance.memory;
        let heap = memory ? " heap=" + Math.round(memory.usedJSHeapSize / 1048576) + "MB" : "";
        let nodes = " dom=" + document.getElementsByTagName("*").length;
        if (parts.length > 0) {
            log("sum", parts.join(" ") + heap + nodes);
        }
    }

    function startObservers() {
        if (typeof PerformanceObserver === "undefined") {
            return;
        }
        let supported = PerformanceObserver.supportedEntryTypes || [];
        if (supported.indexOf("long-animation-frame") >= 0) {
            new PerformanceObserver(function (list) {
                for (let entry of list.getEntries()) {
                    if (entry.duration < LONG_FRAME_MS) {
                        continue;
                    }
                    let scripts = (entry.scripts || []).slice().sort(function (a, b) { return b.duration - a.duration; })
                        .slice(0, 3).map(function (s) {
                            let source = String(s.sourceURL || "").split("/").pop().split("?")[0];
                            return Math.round(s.duration) + "ms " + (s.invoker || "?") + " "
                                + (s.sourceFunctionName || "") + "@" + source + ":" + s.sourceCharPosition;
                        });
                    log("loaf", Math.round(entry.duration) + " ms (blocking " + Math.round(entry.blockingDuration || 0)
                        + ", render " + Math.round(entry.renderStart ? entry.startTime + entry.duration - entry.renderStart : 0)
                        + ") " + scripts.join(" | "));
                    flush();
                }
            }).observe({type: "long-animation-frame", buffered: true});
        } else if (supported.indexOf("longtask") >= 0) {
            new PerformanceObserver(function (list) {
                for (let entry of list.getEntries()) {
                    if (entry.duration >= LONG_FRAME_MS) {
                        log("longtask", Math.round(entry.duration) + " ms");
                        flush();
                    }
                }
            }).observe({type: "longtask", buffered: true});
        }
    }

    function startHeartbeat() {
        let last = Date.now();
        let wasVisible = !document.hidden;
        setInterval(function () {
            let now = Date.now();
            let gap = now - last - HEARTBEAT_MS;
            // hidden pages are throttled / frozen by the browser: only stalls of a visible page count
            if (gap >= STALL_MS && wasVisible && !document.hidden) {
                log("STALL", "main thread blocked ~" + gap + " ms");
                flush();
            }
            last = now;
            wasVisible = !document.hidden;
        }, HEARTBEAT_MS);
    }

    /**
     * Frame heartbeat: a visible page normally paints ~60 frames/s. A gap between two animation frames while
     * the timer heartbeat keeps running means the browser did not present frames (compositor / GPU), not a
     * blocked main thread. Logged when the page was visible throughout.
     */
    function startFrameHeartbeat() {
        if (typeof requestAnimationFrame !== "function") {
            return;
        }
        let last = null;
        let visibleSince = document.hidden ? null : performance.now();
        document.addEventListener("visibilitychange", function () {
            visibleSince = document.hidden ? null : performance.now();
            last = null;
        });
        let frame = function (now) {
            if (last !== null && visibleSince !== null && last >= visibleSince && !document.hidden
                    && now - last >= STALL_MS) {
                log("NOFRAME", "no frame for ~" + Math.round(now - last) + " ms");
                flush();
            }
            last = now;
            requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
    }

    function showViewer() {
        flush();
        let overlay = document.createElement("div");
        overlay.style.cssText = "position:fixed;inset:0;z-index:100000;background:#fff;display:flex;"
            + "flex-direction:column;padding:8px;gap:8px;font-size:12px";
        let text = document.createElement("textarea");
        text.readOnly = true;
        text.style.cssText = "flex:1;font-family:monospace;font-size:11px;white-space:pre;overflow:auto";
        text.value = entries.join("\n");
        let bar = document.createElement("div");
        bar.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
        let button = function (label, action) {
            let b = document.createElement("button");
            b.type = "button";
            b.className = "btn btn-sm btn-secondary";
            b.textContent = label;
            b.addEventListener("click", action);
            bar.appendChild(b);
        };
        button("Copy", function () {
            text.select();
            if (navigator.clipboard) {
                navigator.clipboard.writeText(text.value).catch(function () { document.execCommand("copy"); });
            } else {
                document.execCommand("copy");
            }
        });
        if (navigator.share) {
            button("Share", function () {
                navigator.share({title: "fuzzy-archer debug log", text: text.value}).catch(function () {});
            });
        }
        button("Clear", function () {
            entries = [];
            dirty = true;
            flush();
            text.value = "";
        });
        button("Close", function () { overlay.remove(); });
        overlay.appendChild(bar);
        overlay.appendChild(text);
        document.body.appendChild(overlay);
        text.scrollTop = text.scrollHeight;
    }

    function addButton() {
        let b = document.createElement("button");
        b.type = "button";
        b.textContent = "Debug";
        b.style.cssText = "position:fixed;right:6px;bottom:6px;z-index:99999;opacity:0.7;font-size:11px;padding:2px 6px";
        b.addEventListener("click", showViewer);
        document.body.appendChild(b);
    }

    if (enabled) {
        let store = storage();
        try {
            entries = JSON.parse((store && store.getItem(LOG_KEY)) || "[]");
        } catch (err) {
            entries = [];
        }
        log("----", "page load " + window.location.pathname + window.location.hash);
        log("env", navigator.userAgent + " | " + window.innerWidth + "x" + window.innerHeight + "@" + window.devicePixelRatio
            + " cores=" + (navigator.hardwareConcurrency || "?") + " mem=" + (navigator.deviceMemory || "?") + "GB");
        window.addEventListener("error", function (event) {
            // a minified library error (echarts.min.js:45) needs the calling frames to be traced
            let stack = event.error && event.error.stack ? String(event.error.stack).split("\n").slice(1, 4)
                .map(function (line) { return line.trim().replace(/\?v=\d+/, "").replace(/https?:\/\/[^ )]*\//, ""); }).join(" < ") : "";
            log("ERROR", event.message + " @" + String(event.filename || "").split("/").pop() + ":" + event.lineno
                + (stack ? " | " + stack : ""));
            flush();
        });
        window.addEventListener("unhandledrejection", function (event) {
            let reason = event.reason;
            log("ERROR", "unhandled rejection: " + (reason && reason.message ? reason.message : reason));
            flush();
        });
        document.addEventListener("visibilitychange", function () {
            log("vis", document.hidden ? "hidden" : "visible");
            flush();
        });
        window.addEventListener("pagehide", function (event) {
            log("page", "hide persisted=" + event.persisted);
            flush();
        });
        window.addEventListener("pageshow", function (event) {
            log("page", "show persisted=" + event.persisted);
        });
        window.addEventListener("online", function () { log("net", "online"); });
        window.addEventListener("offline", function () { log("net", "offline"); });
        window.addEventListener("resize", function () { count("resize"); });
        startObservers();
        startHeartbeat();
        startFrameHeartbeat();
        setInterval(summary, SUMMARY_MS);
        setInterval(flush, FLUSH_MS);
        if (document.body) {
            addButton();
        } else {
            document.addEventListener("DOMContentLoaded", addButton);
        }
    }

    return {enabled: enabled, log: log, count: count, time: time, flush: flush};
})();
