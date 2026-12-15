# Charts

All charts of the main page are configured in one section, `[Charts]`. The page has five views:

| View | Shows | Data |
|---|---|---|
| **Live!** | A rolling window of the last hours, updated by MQTT | Archive records of `[JSONGenerator] timespan` hours (default 27) plus MQTT values |
| **Day** | One calendar day | Data files written by the skin |
| **Week**, **Month**, **Year** | Rolling 8, 32 or 367 days, or a calendar period | Data files written by the skin |

Every chart is drawn in every view. You configure it once and override single options per view where needed.

The chart units follow the display units of the report automatically. Unlike the [gauges](gauges.md), charts
need no changes when you change a unit.

> The former section `[LiveCharts]` is no longer read. If it is still present, WeeWX logs a warning. Move its
> charts into `[Charts]` (`live_chart_items` → `chart_items`).

## Structure

```text
[Charts]                         # in weewx.conf: [[[Charts]]]
    chart_items = outTemp, rain  # charts and their order
    ...global options...
    [[refresh]]                  # regeneration intervals
    [[defaults]]                 # default resolution per view
    [[outTemp]]                  # a chart
        ...chart options...
        [[[outTemp]]]            # a series of the chart
            ...series options...
            [[[[week]]]]         # per-view override of the series
        [[[dewpoint]]]           # another series
        [[[year]]]               # chart-level view section: hide the chart in a view
            show = false
```

Chart ids are free names, except `live`, `day`, `week`, `month`, `year`, `refresh` and `defaults`. Series
ids must not be `live`, `day`, `week`, `month` or `year`: inside a chart these names are the per-view
sections. A series id is by default also the observation type. Use `obs_type` if the id differs.

## Choosing the charts

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            chart_items = outTemp, barometer, rain, outHumidity, wind, windDir
```

Default: `outTemp, barometer, rain, outHumidity, wind, windDir, radiation, lightning_strikes, air_quality`.
Charts and series without data are hidden automatically, so the defaults also work for stations without
solar, lightning or air quality sensors.

## Global options

| Option | Default | Meaning |
|---|---|---|
| `chart_items` | see above | Charts and their order |
| `generate` | `true` | `false`: this report generates no data files and only displays those at `data_url`, e.g. those of another report (see [Fundamentals](fundamentals.md#multiple-languages)) |
| `generate_history` | `false` | `false`: only the current day and the rolling week/month/year. `true`: also all completed calendar periods, so you can browse the whole archive. A report with `generate = false` needs `true` as well to show the period picker. |
| `data_url` | `historic_data` | Directory of the data files, relative to the report's pages |
| `show_daynight` | `true` | Day/night background in the Live, Day and Week views |
| `transition_angle` | `8` | Sun angle below the horizon (degrees) used for the twilight shading |
| `gap_threshold` | `1` | Percent of missing archive records that a period tolerates before it is marked as having gaps |
| `state_root` | `<WEEWX_ROOT>/<SQLITE_ROOT>/fuzzy_archer` | Directory for the generator's state |
| `max_retries` | `3` | Retries for a period that failed to generate |
| `retry_backoff` | `600` | Seconds before a retry, doubled on each try |
| `backfill_pause` | `0.02` | Seconds of pause after each generated period during the history backfill. Increase it on slow systems. |

### `generate_history`

With `generate_history = true` a low-priority background worker builds the data files of all completed days,
weeks, months and years once and then keeps up with new periods. The period picker and the
previous/next buttons appear. On a large archive this can take a long time and use several hundred MB of disk
space. Increase `backfill_pause` (e.g. to `0.5`) on a Raspberry Pi.

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            generate_history = true
            backfill_pause = 0.5
```

Completed periods are not recalculated automatically. After you correct archive data or change the
configuration of a series (resolution, aggregation, `gap_threshold`), regenerate them:

```
python -m user.historyregen --period all
```

Run it with WeeWX's Python and the WeeWX `bin` directory on `PYTHONPATH`, as the user WeeWX runs as (e.g.
`sudo -u weewx ...` on a Debian package install). Files created as root cannot be replaced by WeeWX later.
Useful options: `--from`/`--to` (`YYYY`, `YYYY-MM` or `YYYY-MM-DD`), `--series rain`, `--report <name>`,
`--config <weewx.conf>` and `--dry-run`. The same applies to `weectl report run`.

### `[[refresh]]`

Seconds between two regenerations of the current and rolling data files. `0` means every report run.

| View | Default |
|---|---|
| `day` | `0` |
| `week` | `3600` |
| `month` | `10800` |
| `year` | `21600` |

### `[[defaults]]`

The default resolution of each view, separately for lines and bars. `native` uses the archive records.
Aggregated resolutions are `PT5M`, `PT10M`, `PT15M`, `PT30M`, `PT1H`, `PT2H`, `PT3H`, `PT6H` and `P1D`
(not for `live`).

| View | `line` | `bar` |
|---|---|---|
| `live` | `native` | `PT30M` |
| `day` | `native` | `PT30M` |
| `week` | `PT30M` | `PT2H` |
| `month` | `PT2H` | `P1D` |
| `year` | `P1D` | `P1D` |

These are the values of skin.conf. `line_aggregate_type` (default `avg`) is the aggregation of aggregated
line and scatter series without their own `aggregateType` (`windDir` uses `vecdir`).

## Chart options

Options directly below the chart section:

| Option | Default | Meaning |
|---|---|---|
| `showEmpty` | `false` | Keep the chart visible when it has no data in the selected period |
| `showEmptyStartDate` | | `YYYY-MM-DD`: `showEmpty` only for periods that end after this day (e.g. the day a sensor was installed) |
| `animation` | `true` | `false` disables the animation |
| `fontSize` | `10` | Base font size of the chart (see [Font sizes](gauges.md#font-sizes)) |
| `[[[<view>]]]` `show` | `true` | `show = false` hides the whole chart in that view |

The chart-level view section must come **after** the chart's own options and after its series. Otherwise
ConfigObj assigns the following options to the view section.

## Series options

### Data

| Option | Default | Meaning |
|---|---|---|
| `obs_type` | the series id | WeeWX observation type |
| `data_binding` | the WeeWX default binding | Database binding |
| `plotType` | `line` | `line`, `bar` or `scatter` |
| `aggregateType` | `line_aggregate_type` | `avg`, `min`, `max`, `sum`, `count`, `first`, `last`; `vecavg`/`vecdir` for wind. Required for bars with an aggregated resolution. |
| `aggregateInterval` | view default | Resolution for all views, e.g. `PT1H` |
| `statistics` | depends on `aggregateType` | Statistics in the legend: `min, max, avg` (default), `sum, max` for `sum` |
| `show` | `true` | `false` hides the series in all views |
| `showEmpty` | inherited from the chart | Keep the series visible without data |
| `showEmptyStartDate` | inherited from the chart | See chart options |
| `dataReferences` | | Scatter charts: ids of other series of the same chart whose values are attached to each point |
| `payload_key` | detected | Live only, for non-standard MQTT payloads, see [MQTT](mqtt.md#payload-keys) |
| `convertFunction` | | Live only, with `payload_key` |

### Display

| Option | Meaning |
|---|---|
| `seriesName` | Legend text. Default: the label of the observation (`[Labels] [[Generic]]`). |
| `lineColor` | Color of the series (CSS color, quote values that start with `#`) |
| `lineWidth` | Line width. `0` together with `symbol` draws points only. |
| `decimals` | Decimals in the tooltip, legend and axis labels. Default `1` (`0` for wind direction). |
| `showMaxMarkPoint`, `showMinMarkPoint` | Mark the maximum and minimum. In the Live view one pair per calendar day. |
| `showAvgMarkLine` | Draw a line at the average |
| `yAxisIndex` | `1`, `2`, ...: put the series on an additional y axis |
| `yAxisMin` | Lower end of the y axis |
| `interval`, `minInterval`, `maxInterval`, `splitNumber` | Y axis ticks (ECharts options). `minInterval = 1` gives integer labels. |
| `labelFontSize` | Font size of the y axis labels (default 11, see [Font sizes](gauges.md#font-sizes)) |
| `showTooltipValueNone` | Show empty buckets as "-" in the tooltip. Default `true` for bars. |
| `symbol`, `symbolSize` | Point symbol (`circle`, `rect`, `path://…`) and size (a number or a JavaScript function) |

Axis options (`interval`, `yAxisMin`, `labelFontSize`, ...) are taken from the first series of each axis.

In the aggregated views, the aggregation is appended to the legend text, e.g. "Outside temperature (Max)".

The complete reference, including the resolution priority and the default statistics, is in the
[history data contract, section 6](../historic-data-contract.md#6-configuration-charts).

### Per-view overrides

Below a series, the sections `[[[[live]]]]`, `[[[[day]]]]`, `[[[[week]]]]`, `[[[[month]]]]` and
`[[[[year]]]]` (in `skin.conf` depth) override `show`, `plotType`, `aggregateType` and
`aggregateInterval` for one view.

## Examples

All examples go into `[[Defaults]]`, so they apply to every language. With a single report you can use the
report section as well.

### Change a color

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            [[[[outTemp]]]]
                [[[[[outTemp]]]]]
                    lineColor = '#e6550d'
```

### Add a chart

A chart for inside temperature and humidity, the humidity on a second y axis, placed after outside
temperature:

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            chart_items = outTemp, inside, barometer, rain, outHumidity, wind, windDir, radiation
            [[[[inside]]]]
                [[[[[inTemp]]]]]
                    lineColor = '#b44242'
                    decimals = 1
                    showMaxMarkPoint = true
                    showMinMarkPoint = true
                [[[[[inHumidity]]]]]
                    yAxisIndex = 1
                    lineColor = '#428bca'
                    decimals = 0
```

### Add a series to an existing chart

Add the heat index and the wind chill to the temperature chart:

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            [[[[outTemp]]]]
                [[[[[heatindex]]]]]
                    lineColor = '#fc7604'
                    decimals = 1
                [[[[[windchill]]]]]
                    lineColor = '#34cefc'
                    decimals = 1
```

New series are appended after the existing ones.

### Hide a chart or a series in a view

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            [[[[windDir]]]]
                [[[[[live]]]]]          # chart level: no wind direction chart in Live!
                    show = false
            [[[[outTemp]]]]
                [[[[[dewpoint]]]]]
                    [[[[[[month]]]]]]   # series level: no dew point in the month view
                        show = false
```

### Daily maximum and minimum in the year view

The default `outTemp` chart already does this with two additional series that are shown only in the year
view. The same pattern for the barometer: the daily average is replaced by the daily minimum and maximum.

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            [[[[barometer]]]]
                [[[[[barometer]]]]]
                    [[[[[[year]]]]]]
                        show = false
                [[[[[max_barometer]]]]]
                    obs_type = barometer
                    lineColor = '#b44242'
                    seriesName = Barometer
                    [[[[[[live]]]]]]
                        show = false
                    [[[[[[day]]]]]]
                        show = false
                    [[[[[[week]]]]]]
                        show = false
                    [[[[[[month]]]]]]
                        show = false
                    [[[[[[year]]]]]]
                        aggregateType = max
                [[[[[min_barometer]]]]]
                    obs_type = barometer
                    lineColor = '#428bca'
                    seriesName = Barometer
                    [[[[[[live]]]]]]
                        show = false
                    [[[[[[day]]]]]]
                        show = false
                    [[[[[[week]]]]]]
                        show = false
                    [[[[[[month]]]]]]
                        show = false
                    [[[[[[year]]]]]]
                        aggregateType = min
```

The legend then shows "Barometer (Max)" and "Barometer (Min)".

### Bars with a different resolution

Rain as hourly sums in the Day view and as daily sums in the Week view:

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            [[[[rain]]]]
                [[[[[rain]]]]]
                    [[[[[[day]]]]]]
                        aggregateInterval = PT1H
                    [[[[[[week]]]]]]
                        aggregateInterval = P1D
```

A bar series always needs `aggregateType` (here `sum`, inherited from `skin.conf`). For a new bar series set
it yourself, e.g. `plotType = bar` and `aggregateType = sum`.

### A series from another database

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            chart_items = outTemp, soil, barometer, rain, outHumidity, wind, windDir
            [[[[soil]]]]
                [[[[[soilTemp1]]]]]
                    data_binding = soil_binding
                    seriesName = Soil temperature 10 cm
                    lineColor = '#8c510a'
                    decimals = 1
```

### Keep an empty chart visible

```ini
[StdReport]
    [[Defaults]]
        [[[Charts]]]
            [[[[lightning_strikes]]]]
                showEmpty = true
                showEmptyStartDate = 2024-03-01
```

### Decimals per language

Some language files set `decimals` for charts, e.g. the barometer with one decimal in `metricwx`. Like gauge
ranges, set such unit-dependent options in the report section.

```ini
[StdReport]
    [[Bootstrap]]
        lang = de
        [[[Charts]]]
            [[[[barometer]]]]
                [[[[[barometer]]]]]
                    decimals = 0
```

## Troubleshooting

| Symptom | Cause |
|---|---|
| A chart is missing | Not in `chart_items`, or no data in the selected period (set `showEmpty = true`) |
| A series is missing | No data for it. Check `obs_type` and `data_binding`. |
| Bar series skipped, warning in the log | A bar with an aggregated resolution needs `aggregateType` |
| Old periods show old settings | Completed periods are not recalculated. Run `historyregen`. |
| `permission denied in .../historic_data/...` or `.../fuzzy_archer/...` in the log | The directory was created by another user, usually by `sudo weectl report run` or `historyregen` run as root. Give the WeeWX user ownership (`sudo chown -R weewx: <directory>`) and run manual commands with `sudo -u weewx`. |
| Options of a chart are ignored | The chart-level view section (`[[[[[live]]]]]`) came before the options. Move it to the end. |
| Live values do not update | See [MQTT](mqtt.md) |
