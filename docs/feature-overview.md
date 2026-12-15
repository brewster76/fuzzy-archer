# fuzzy-archer Bootstrap skin – feature overview

fuzzy-archer is a responsive theme ("skin") for the [WeeWX](https://weewx.com) weather station software. It
shows the current conditions as interactive gauges, the recent past as interactive charts, and – new in this
version – lets visitors browse **every day, week, month and year of the station's entire history** directly in
the browser.

All screenshots were taken from the live example station Rif (Salzburg, Austria):
[English](https://www.kainzbauer.net/weather/Rif/en/index.html) ·
[German](https://www.kainzbauer.net/weather/Rif/de/index.html). The station's full history (since August 2015) is
enabled on both.

Contents:

1. [Core features](#1-core-features)
2. [New: interactive period views](#2-new-interactive-period-views)
3. [New: browsing the entire station history](#3-new-browsing-the-entire-station-history)
4. [Extensibility](#4-extensibility)
5. [Requirements and further reading](#5-requirements-and-further-reading)

---

## 1. Core features

### 1.1 Main page: gauges, station info and Live! charts

![Main page with gauges, station info and Live! charts](images/overview.png)

The main page combines three areas:

- **Gauges** (left) for outside temperature, barometer, wind direction, humidity, wind speed and gusts. The
  colored ring marks value ranges (e.g. frost, storm), the shaded sectors show the value distribution of the
  recent past. An optional **wind radar** shows the mean wind speed and maximum gust per compass direction.
- **Station info** below the gauges: position and altitude, sunrise/sunset, moon phase and rise/set, rain
  totals (today, week, month, year, 24 h, 72 h, 30 and 365 days), station and server uptime. An image carousel
  with lightbox can be added.
- **Live! charts** (right) for the last hours (default 27): temperature/dew point, barometer, rain, humidity,
  wind, wind direction, radiation/UV, lightning and air quality. They show day/night shading, min/max markers
  and the average line. Charts and series without data (e.g. no lightning sensor) are hidden automatically.

With an MQTT broker the gauges and the Live! charts are updated **in real time** (e.g. every 10 seconds on the
example site) without reloading the page. See [MQTT](configuration/mqtt.md).

### 1.2 Mobile layout

<img src="images/mobile.png" alt="Mobile layout" width="320">

The layout is based on Bootstrap 5 and adapts to phones and tablets. On small screens the navigation turns into
icons, gauges and charts are stacked. Font sizes of gauges and charts follow the browser font size.

### 1.3 Statistics

![Statistics page](images/stats.png)

The Stats page lists highs, lows, averages and sums for today, this week, this month, this year and since the
station went online, each with the time of the extreme. The tables and rows are configurable
([Stats](configuration/stats.md)).

### 1.4 Color-coded history tables

![History tables](images/history-tables.png)

The History page shows one color-coded table per item: one row per year, one column per month, an optional year
column and "Overall" rows with the minimum, average and maximum of each month over all years. Predefined
tables: minimum/average/maximum temperature, rain, rain rate, rain days, maximum gust, lightning, and climate
counts such as summer, hot, desert, vegetation, frost and ice days. NOAA monthly and yearly reports are linked
below the tables. See [History tables](configuration/history.md).

### 1.5 Further pages and languages

- **News** page fed from the configuration, **About** page as an example for custom content.
- **Multiple languages**: Catalan, Czech, Dutch, English, Finnish, French, German, Greek, Italian, Korean,
  Norwegian, Spanish, Thai and Chinese. Each language is a separate report; a menu in the navigation bar
  switches between them.
- **Units** follow the WeeWX unit system of the report (US, metric, metricwx) and can be overridden per unit
  group. Charts convert automatically.

---

## 2. New: interactive period views

Day, Week, Month and Year are no longer static PNG images on separate pages. They are interactive
[Apache ECharts](https://echarts.apache.org) views on the main page, next to Live!, with tooltips, clickable
legends to toggle series, min/max markers and day/night shading.

| View | Opens as | Default resolution (lines / bars) |
|---|---|---|
| Live! | rolling window of the last hours, updated via MQTT | archive records / 30 min |
| Day | today (calendar day) | archive records / 30 min |
| Week | rolling 8 days | 30 min / 2 h |
| Month | rolling 32 days | 2 h / 1 day |
| Year | rolling 367 days | 1 day / 1 day |

![Week view, rolling 8 days](images/week-rolling.png)

*Week view: rolling window of the last 8 days, marked with the "rolling" badge.*

![Year view, rolling 367 days](images/year-rolling.png)

*Year view: daily maximum and minimum temperature, daily rain sums, daily averages.*

Key points:

- **Every chart is configured once** in the section `[Charts]` and shown in all views. Per-view differences
  (resolution, aggregation, plot type, hiding) are set in small override sections.
- **Aggregation is done server-side** with WeeWX itself (`avg`, `min`, `max`, `sum`, vector average for wind
  …), on local wall-clock boundaries (5 min … 1 day), correct across daylight saving time changes.
- **Statistics in the legend** (min, max, average or sum) are computed over exactly the shown period, not from
  the plotted points; extremes come from the WeeWX daily summaries and include LOOP highs/lows.
- The running day and the rolling windows are **refreshed in the background** (day on every report run, week
  hourly, month every 3 h, year every 6 h; configurable).
- Each view has its **own URL**, e.g. `index.html#day`, `#week`, `#month`, `#year`, so a view can be
  bookmarked or linked.
- Day/night backgrounds work **without extra dependencies**: if skyfield is not installed, the sun position is
  approximated in pure Python.

---

## 3. New: browsing the entire station history

With one option, `generate_history = true`, the skin makes the **complete archive** of the station browsable
in the front end: every single day, every week, month and year since the first record.

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            generate_history = true
            backfill_pause = 0.5     # optional: slower backfill on a Raspberry Pi
```

### 3.1 Navigation

![Year 2018 from the history](images/history-year-2018.png)

*Year view of 2018. The toolbar shows the previous/next arrows, the calendar picker and the
"Current" button that returns to the rolling window.*

When history is enabled, the toolbar of the period views gains:

- **◀ / ▶ arrows** to step to the previous or next calendar day, week, month or year,
- a **calendar picker** to jump directly to any period,
- a **Today / Current** button to return to the running day or the rolling window,
- the **data timestamp** ("Data as of …") of the shown file.

The calendar picker adapts to the view: a month calendar for days (and weeks), a month grid for months, a year
list for years. Periods without data, not yet generated or in the future are disabled and labelled
accordingly.

| Day picker | Month picker |
|:---:|:---:|
| ![Day picker](images/picker-day.png) | ![Month picker](images/picker-month.png) |

### 3.2 Deep links to any period

Every period has a permanent URL, so interesting weather events can be shared directly:

| Period | URL fragment | Example |
|---|---|---|
| Day | `#day/yyyyMMdd` | [`#day/20190728`](https://www.kainzbauer.net/weather/Rif/en/index.html#day/20190728) |
| Week | `#week/yyyyMMdd` (first day of the week) | [`#week/20210712`](https://www.kainzbauer.net/weather/Rif/en/index.html#week/20210712) |
| Month | `#month/yyyyMM` | [`#month/202107`](https://www.kainzbauer.net/weather/Rif/en/index.html#month/202107) |
| Year | `#year/yyyy` | [`#year/2018`](https://www.kainzbauer.net/weather/Rif/en/index.html#year/2018) |

![A summer thunderstorm day in 2019](images/history-day-20190728.png)

*28 July 2019: a thunderstorm in the evening (39 mm of rain), visible in full archive resolution with day/night
shading.*

### 3.3 Data quality is visible

![August 2015 marked as incomplete](images/history-month-201508.png)

*August 2015, the month the station went online: the period is marked "Incomplete data" because
more than `gap_threshold` percent (default 1 %) of the archive records are
missing.*

### 3.4 How it works

- A **low-priority background worker** inside WeeWX builds the data files of all completed periods once
  (backfill) and then keeps up with each newly completed day, week, month and year. The report run itself never
  waits for it. On the example station the backfill created 4879 period files for 11 years of data.
- Completed periods are written as **immutable, gzip-compressed JSON files** (one file per period with all
  series and the sun events) to `historic_data/` in the report directory. They work with any static web server,
  FTP or rsync upload; writes are atomic, so uploads never see partial files.
- A **manifest** split into yearly segments tells the browser which periods exist. The browser only loads the
  segment and the period file it needs, so even decades of data stay fast.
- Every file is fetched with a content hash (`?r=<rev>`): files are cached by browsers and CDNs indefinitely
  and invalidated automatically when they are regenerated.
- After correcting archive data or changing the chart configuration, completed periods can be regenerated
  selectively:

  ```
  python -m user.historyregen --period all
  python -m user.historyregen --period day month --from 2024-06 --to 2024-08
  python -m user.historyregen --period all --series rain
  ```

- Several language reports can **share one data set**: the other reports set `generate = false` and point
  `data_url` to the first report's `historic_data/`. They need `generate_history = true` as well to show the
  period picker, so it is best set in `[[Defaults]]`.
- Disk usage depends on archive length and the number of series (typically a few hundred MB for many years).

The file formats and the exact time semantics (half-open intervals, local calendar boundaries, DST handling)
are specified in the [history data contract](historic-data-contract.md).

---

## 4. Extensibility

The skin is designed to be adapted **without editing its files**. All customizations go into `weewx.conf`
below `[StdReport]` and survive upgrades; WeeWX merges them over the skin defaults. Settings in
`[[Defaults]]` apply to all language reports at once. See [Configuration](configuration/README.md).

### 4.1 Charts

- Add charts and series for **any WeeWX observation**, including those from **other databases**
  (`data_binding`), e.g. soil temperature, inside climate, air quality, a second rain gauge.
- Choose plot type (`line`, `bar`, `scatter`), aggregation, resolution, colors, axes, decimals, markers and
  legend statistics per series.
- **Per-view overrides**: e.g. hourly rain sums in Day, daily sums in Week; daily min/max instead of the
  average in Year; hide a series or a whole chart in a single view.

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            chart_items = outTemp, inside, barometer, rain, outHumidity, wind, windDir
            [[[[inside]]]]
                [[[[[inTemp]]]]]
                    lineColor = '#b44242'
                [[[[[inHumidity]]]]]
                    yAxisIndex = 1
                    decimals = 0
```

New charts automatically appear in Live!, Day, Week, Month, Year **and in the whole history** (after
`python -m user.historyregen --period all --series inTemp inHumidity` for the already completed periods).

### 4.2 Gauges and wind radar

Add, remove or reorder gauges, set ranges and the colored ring per unit system and local climate, and enable
the wind radar ([Gauges](configuration/gauges.md)).

### 4.3 History tables and statistics

Define new history tables with your own thresholds and color scales, e.g. "tropical nights" (minimum ≥ 20 °C)
with counting aggregates such as `min_ge`, `max_le`, `sum_ge`. Thresholds are unit-aware. The statistics page
can be extended with any observation and aggregate ([History](configuration/history.md),
[Stats](configuration/stats.md)).

### 4.4 Pages, navigation and look

- **Custom pages** (e.g. webcam) from a small Cheetah template, added to the navigation with text, icon and
  link; submenus are supported.
- Gauges and station info can be **hidden per page**.
- **Extra CSS and JavaScript** files via `[Extras] extra_css` / `extra_js`.
- **Station info items** and an **image carousel** with captions in all languages
  ([Station info](configuration/station-info.md)).
- **News items** directly from the configuration.

### 4.5 Live data sources

MQTT connections, topics and payload keys are configurable. Payload keys of weewx-mqtt are detected
automatically; other publishers can be mapped with `payload_key` and an optional `convertFunction`
([MQTT](configuration/mqtt.md)).

### 4.6 Languages and texts

All texts, labels and chart captions can be overridden per report in `[Texts]` and `[Labels]`, and new
languages can be added as language files.

---

## 5. Requirements and further reading

- WeeWX 5.5 or newer.
- Optional: an MQTT broker and the weewx-mqtt extension for live data; skyfield for exact sun positions.
- Bundled libraries: Bootstrap 5.3, Bootstrap Icons, Apache ECharts, Luxon, MQTT.js (licenses in
  `skins/Bootstrap/license/`).

| Topic | Document |
|---|---|
| Configuration guide | [configuration/README.md](configuration/README.md) |
| Charts and period views | [configuration/charts.md](configuration/charts.md) |
| Data files and history backend | [historic-data-contract.md](historic-data-contract.md) |
| Gauges | [configuration/gauges.md](configuration/gauges.md) |
| History tables | [configuration/history.md](configuration/history.md) |
| MQTT | [configuration/mqtt.md](configuration/mqtt.md) |
