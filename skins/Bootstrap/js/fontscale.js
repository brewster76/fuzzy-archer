/*
 * Font sizes of charts and gauges follow the browser font size like the rest of the page.
 * ECharts only accepts pixel sizes, so configured sizes are px at the default root font size
 * (16 px) and are scaled by root font size / 16, i.e. they behave like rem.
 * Needs echarts.min.js; loaded before the chart and gauge scripts, which also use its resize helpers.
 */
const FONT_SCALE_BASE_PX = 16;
const CHART_THEME = "fuzzyArcher";

const fontScale = (function () {
    let rootSize = parseFloat(window.getComputedStyle(document.documentElement).fontSize);
    return Number.isFinite(rootSize) && rootSize > 0 ? rootSize / FONT_SCALE_BASE_PX : 1;
})();

/** Scaled pixel size of a configured font size; `fallback` if `px` is not a number. */
function remPx(px, fallback) {
    let size = parseFloat(px);
    if (!Number.isFinite(size)) {
        size = parseFloat(fallback);
    }
    return Number.isFinite(size) ? Math.round(size * fontScale * 10) / 10 : undefined;
}

// ECharts' built-in default font sizes, scaled; explicit sizes in an option take precedence. Texts without
// a built-in size (legend, axis names, radar names, ...) inherit textStyle.
(function () {
    let axis = {axisLabel: {fontSize: remPx(12)}};
    echarts.registerTheme(CHART_THEME, {
        textStyle: {fontSize: remPx(12)},
        title: {textStyle: {fontSize: remPx(18)}, subtextStyle: {fontSize: remPx(12)}},
        tooltip: {textStyle: {fontSize: remPx(14)}},
        categoryAxis: axis,
        valueAxis: axis,
        logAxis: axis,
        timeAxis: axis,
        gauge: {axisLabel: {fontSize: remPx(12)}, title: {fontSize: remPx(16)}, detail: {fontSize: remPx(30)}},
    });
})();

const chartSizes = new WeakMap();

/**
 * Resizes an ECharts instance only if its container changed size: a resize re-renders the whole chart,
 * and mobile browsers fire resize events while scrolling (address bar shown / hidden, height only).
 * Hidden containers (no size) are skipped. Returns true if the chart was resized.
 */
function resizeChartIfNeeded(chart) {
    if (chart === undefined || chart === null || chart.isDisposed()) {
        return false;
    }
    let dom = chart.getDom();
    let width = dom.clientWidth;
    let height = dom.clientHeight;
    let last = chartSizes.get(chart);
    if (width === 0 || height === 0 || (last !== undefined && last.width === width && last.height === height)) {
        return false;
    }
    chartSizes.set(chart, {width: width, height: height});
    chart.resize();
    return true;
}

/** Calls `callback` at most once per animation frame for a burst of window resize events. */
function onWindowResize(callback) {
    let scheduled = false;
    window.addEventListener("resize", function () {
        if (scheduled) {
            return;
        }
        scheduled = true;
        window.requestAnimationFrame(function () {
            scheduled = false;
            callback();
        });
    });
}

// Canvas resolution of charts and gauges: high-density phone screens (e.g. 2.6 or 3) multiply the pixels
// to draw and upload per redraw; 2 is still sharp.
const CHART_MAX_PIXEL_RATIO = 2;

/** echarts.init() options with the capped device pixel ratio. */
function chartInitOptions(options) {
    return Object.assign({devicePixelRatio: Math.min(window.devicePixelRatio || 1, CHART_MAX_PIXEL_RATIO)}, options);
}

// element -> true / false once the IntersectionObserver reported it; unknown elements count as visible
const elementsInView = new WeakMap();
const visibilityCallbacks = new WeakMap();
const visibilityObserver = typeof IntersectionObserver === "undefined" ? null
    : new IntersectionObserver(function (observed) {
        for (let item of observed) {
            elementsInView.set(item.target, item.isIntersecting);
            let callback = visibilityCallbacks.get(item.target);
            if (callback !== undefined) {
                callback(item.isIntersecting);
            }
        }
    }, {rootMargin: "100px"});

/**
 * Tracks whether `element` is on screen (with a 100 px margin; hidden / display:none elements are not).
 * callback(visible) is called on every change, so content skipped while off screen can be drawn.
 */
function observeVisibility(element, callback) {
    if (visibilityObserver === null || element === null || element === undefined) {
        return;
    }
    visibilityCallbacks.set(element, callback);
    visibilityObserver.observe(element);
}

/** False only for an element observed by observeVisibility() and currently off screen. */
function isInView(element) {
    return elementsInView.get(element) !== false;
}

// Canvas resolution of charts and gauges: high-density phone screens (e.g. 2.6 or 3) multiply the pixels
// to draw and upload per redraw; 2 is still sharp.
const CHART_MAX_PIXEL_RATIO = 2;

/** echarts.init() options with the capped device pixel ratio. */
function chartInitOptions(options) {
    return Object.assign({devicePixelRatio: Math.min(window.devicePixelRatio || 1, CHART_MAX_PIXEL_RATIO)}, options);
}

// element -> true / false once the IntersectionObserver reported it; unknown elements count as visible
const elementsInView = new WeakMap();
const visibilityCallbacks = new WeakMap();
const visibilityObserver = typeof IntersectionObserver === "undefined" ? null
    : new IntersectionObserver(function (observed) {
        for (let item of observed) {
            elementsInView.set(item.target, item.isIntersecting);
            let callback = visibilityCallbacks.get(item.target);
            if (callback !== undefined) {
                callback(item.isIntersecting);
            }
        }
    }, {rootMargin: "100px"});

/**
 * Tracks whether `element` is on screen (with a 100 px margin; hidden / display:none elements are not).
 * callback(visible) is called on every change, so content skipped while off screen can be drawn.
 */
function observeVisibility(element, callback) {
    if (visibilityObserver === null || element === null || element === undefined) {
        return;
    }
    visibilityCallbacks.set(element, callback);
    visibilityObserver.observe(element);
}

/** False only for an element observed by observeVisibility() and currently off screen. */
function isInView(element) {
    return elementsInView.get(element) !== false;
}

// Canvas resolution of charts and gauges: high-density phone screens (e.g. 2.6 or 3) multiply the pixels
// to draw and upload per redraw; 2 is still sharp.
const CHART_MAX_PIXEL_RATIO = 2;

/** echarts.init() options with the capped device pixel ratio. */
function chartInitOptions(options) {
    return Object.assign({devicePixelRatio: Math.min(window.devicePixelRatio || 1, CHART_MAX_PIXEL_RATIO)}, options);
}

// element -> true / false once the IntersectionObserver reported it; unknown elements count as visible
const elementsInView = new WeakMap();
const visibilityCallbacks = new WeakMap();
const visibilityObserver = typeof IntersectionObserver === "undefined" ? null
    : new IntersectionObserver(function (observed) {
        for (let item of observed) {
            elementsInView.set(item.target, item.isIntersecting);
            let callback = visibilityCallbacks.get(item.target);
            if (callback !== undefined) {
                callback(item.isIntersecting);
            }
        }
    }, {rootMargin: "100px"});

/**
 * Tracks whether `element` is on screen (with a 100 px margin; hidden / display:none elements are not).
 * callback(visible) is called on every change, so content skipped while off screen can be drawn.
 */
function observeVisibility(element, callback) {
    if (visibilityObserver === null || element === null || element === undefined) {
        return;
    }
    visibilityCallbacks.set(element, callback);
    visibilityObserver.observe(element);
}

/** False only for an element observed by observeVisibility() and currently off screen. */
function isInView(element) {
    return elementsInView.get(element) !== false;
}
