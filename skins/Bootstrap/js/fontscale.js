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
