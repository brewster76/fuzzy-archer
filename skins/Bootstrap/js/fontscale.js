/*
 * Font sizes of charts and gauges follow the browser font size like the rest of the page.
 * ECharts only accepts pixel sizes, so configured sizes are px at the default root font size
 * (16 px) and are scaled by root font size / 16, i.e. they behave like rem.
 * Needs echarts.min.js; loaded before the chart and gauge scripts.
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
