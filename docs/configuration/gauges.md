# Gauges

The gauges in the side panel show the current value of an observation. A colored ring marks important ranges,
and a heat map shows how the values were distributed during the Live window. The section is `[LiveGauges]`.

## How a gauge gets its data

- The gauges share their data with the **Live!** charts. A gauge and a Live chart of the same observation use
  the same data series, which is queried only once. The gauges therefore need the `[Charts]` section, which
  is present by default.
- The data covers the Live window, set by `[JSONGenerator] timespan` in hours (default 27).
- The **needle** shows the newest value: the latest MQTT value if MQTT is configured, otherwise the latest
  archive record. See [MQTT](mqtt.md).
- The **heat map** (the reddish shading behind the ring) shows how often each value occurred during the Live
  window. The more often, the stronger the red.

## Choosing the gauges

`live_gauge_items` sets which gauges are shown and in which order. Every listed gauge needs its own section.
The name of the gauge is the WeeWX observation type, e.g. `outTemp`, `inTemp`, `UV`, `rainRate`.

```ini
[StdReport]
    [[Defaults]]
        [[[LiveGauges]]]
            live_gauge_items = outTemp, outHumidity, barometer, windDir, windSpeed, windGust
```

Default: `outTemp, barometer, windDir, outHumidity, windSpeed, windGust`.

## Options

| Option | Default | Meaning |
|---|---|---|
| `minvalue` | | Lowest value of the scale, in the display unit |
| `maxvalue` | | Highest value of the scale, in the display unit |
| `splitnumber` | | Number of labeled sections of the scale (see [Ticks](#ticks-splitnumber)) |
| `lineColor` | | List of ring colors (see [The colored ring](#the-colored-ring-linecolor-and-linecoloruntil)) |
| `lineColorUntil` | | List of values where each ring color ends, same number of entries as `lineColor` |
| `decimals` | | Decimals of the value shown below the needle |
| `gaugeName` | label of the observation | Title of the gauge. Not translated; prefer `[[[Labels]]] [[[[Generic]]]]`, see [Fundamentals](fundamentals.md#texts-and-labels) |
| `heatMapEnabled` | `true` | `false` hides the heat map |
| `stuckNeedleEnabled` | `true` | If the latest record has no value, `true` keeps the needle at the most recent valid value. `false` hides the needle. |
| `animation` | `true` | `false` moves the needle without animation |
| `labelFontSize` | `8` | Font size of the scale labels (windDir: `12`), see [Font sizes](#font-sizes) |
| `labelColor` | `#777` | Color of the scale labels |
| `titleFontSize` | `10` | Font size of the title |
| `titleColor` | `#777` | Color of the title |
| `detailFontSize` | `12` | Font size of the value |
| `detailColor` | `#777` | Color of the value |
| `data_binding` | the skin's `data_binding`, else `wx_binding` | Database binding of the observation |
| `data_type` | the gauge name | Observation type, if it differs from the gauge name |
| `aggregateInterval` | | Seconds. Together with `aggregateType`, the heat map uses aggregated values instead of the single records. |
| `aggregateType` | | `avg`, `min`, `max`, `sum`, ... for `aggregateInterval` |
| `payload_key` | detected | Only for non-standard MQTT payloads, see [MQTT](mqtt.md#payload-keys) |
| `convertFunction` | | Only with `payload_key`, see [MQTT](mqtt.md#payload-keys) |

Colors are CSS colors: `'#428bca'`, `'#428bca80'` (with alpha), `rgb(66,139,202)` or names like `red`. Quote
values that start with `#`, otherwise WeeWX reads them as a comment.

### Font sizes

Font sizes of gauges and charts (`labelFontSize`, `titleFontSize`, `detailFontSize`, the chart option `fontSize`)
are given in px for the default browser font size of 16 px. They are scaled with the root font size of the page,
like `rem` in CSS: if a visitor sets a larger font size in the browser, the texts of gauges, charts and the wind
radar grow with the rest of the page. This also applies to the ECharts defaults the skin does not set (legend,
tooltip, x axis labels). The browser zoom works as before.

## The colored ring: `lineColor` and `lineColorUntil`

The ring around the scale is divided into colored segments. `lineColor` lists the colors.
`lineColorUntil` lists, for each color, the value **up to which** this color is drawn. Each segment starts
where the previous one ends. The first segment starts at `minvalue`.

```ini
lineColor      = '#428bca', '#b44242'
lineColorUntil = 0,         maxvalue
```

With `minvalue = -20` and `maxvalue = 40` this draws:

```
-20 ──────── 0 ─────────────────────────── 40
   [  blue   ][            red             ]
```

- Both lists need the same number of entries, and the values must increase. The skin does not check the
  order; decreasing values give a wrongly colored ring.
- Besides numbers, you can use the keywords `minvalue` and `maxvalue`. They stand for the gauge's
  `minvalue` and `maxvalue`, so you don't have to repeat the numbers.
- End the last segment at `maxvalue`. Otherwise the rest of the ring stays empty.
- The tick marks of the scale take the color of the segment they are in.
- The values are in the **display unit** (see below). They are not converted.

### What the colors are good for

Use the color change to mark a value that means something for the observation:

| Observation | Typical mark |
|---|---|
| Temperature | Freezing point: `0` °C / `32` °F |
| Barometer | Standard pressure: `1013` mbar/hPa / `29.92` inHg |
| Wind speed | Gale or storm, e.g. Beaufort 8 (`62` km/h, `17.2` m/s, `39` mph, `34` knots) or Beaufort 9 (`75` km/h, `20.8` m/s, `47` mph, `41` knots) |
| Humidity | One color: `lineColor = '#428bca'`, `lineColorUntil = maxvalue` |
| UV index | WHO scale, see the example below |

A ring with more segments, e.g. temperature in °C:

```ini
lineColor      = '#3466fc', '#34cefc', '#04ba04', '#fcce34', '#fc7604', '#cc0204'
lineColorUntil = -10,       0,         20,        25,        30,        maxvalue
```

## Ticks: `splitnumber`

`splitnumber` is the number of **labeled sections** of the scale. Each section is divided into 5 minor
ticks. The heat map uses the same minor ticks, so a larger `splitnumber` also gives a finer heat map.

Choose `splitnumber` so that `(maxvalue - minvalue) / splitnumber` is a round number:

| minvalue … maxvalue | splitnumber | Step | Labels |
|---|---|---|---|
| -20 … 40 | 6 | 10 | -20, -10, 0, 10, 20, 30, 40 |
| -30 … 30 | 6 | 10 | -30, -20, … 30 |
| 0 … 100 | 10 | 10 | 0, 10, 20, … 100 |
| 970 … 1050 | 4 | 20 | 970, 990, 1010, 1030, 1050 |
| 28 … 32 | 4 | 1 | 28, 29, 30, 31, 32 |
| 0 … 100 (km/h) | 5 | 20 | 0, 20, 40, 60, 80, 100 |
| 0 … 12 (UV) | 6 | 2 | 0, 2, 4, … 12 |

The labels show at most one decimal, so a step like 3.333 looks untidy. About 4 to 10 sections fit the
gauge size well.

## Units: one configuration per unit system

The gauges show values in the **display unit** of the report: the unit system (`unit_system`, or the one set
by the language file) plus any `[[[Units]]] [[[[Groups]]]]` overrides. `minvalue`, `maxvalue` and
`lineColorUntil` are plain numbers in that unit. **They are not converted.** A temperature gauge from 0 to 100
makes sense in °F, but not in °C.

The defaults therefore depend on the language file:

| Gauge | `skin.conf` and `lang = en` (US units) | Most languages (`metricwx`) | `lang = zh` (`metric`) |
|---|---|---|---|
| outTemp | 0 … 100 °F, split 10, until 32 | -20 … 40 °C, split 6, until 0 | -20 … 50 °C, split 7, until 0 |
| barometer | 28 … 32 inHg, split 4, until 29.92 | 970 … 1050 mbar, split 4, until 1013 | 970 … 1050 mbar, split 4, until 1013 |
| windSpeed | 0 … 60 mph, split 6, until 46 | 0 … 30 m/s, split 6, until 20.8 | 0 … 100 km/h, split 5, until 75 |
| windGust | 0 … 100 mph, split 10, until 46 | 0 … 50 m/s, split 10, until 20.8 | 0 … 160 km/h, split 8, until 75 |
| outHumidity | 0 … 100 %, split 5 | same | same |

As soon as you change a unit (e.g. `group_speed = km_per_hour` with `lang = de`) or a range (e.g. for your
climate), set the gauge options in the **report section**. The language file is merged after
`[[Defaults]]`, so gauge ranges in `[[Defaults]]` would be overridden (see
[Fundamentals](fundamentals.md#why-this-order-matters)).

If you run several reports with different unit systems, give each report section its own gauge ranges.

### US units (°F, inHg, mph)

```ini
[StdReport]
    [[Bootstrap]]
        lang = en
        [[[LiveGauges]]]
            [[[[outTemp]]]]
                minvalue = -20
                maxvalue = 110
                splitnumber = 13
                lineColorUntil = 32, maxvalue
            [[[[windGust]]]]
                maxvalue = 80
                splitnumber = 8
                lineColorUntil = 47, maxvalue          # Beaufort 9
```

### Metric units with km/h and hPa

```ini
[StdReport]
    [[Bootstrap]]
        lang = de
        [[[Units]]]
            [[[[Groups]]]]
                group_speed = km_per_hour
                group_speed2 = km_per_hour2
                group_pressure = hPa
        [[[LiveGauges]]]
            [[[[windSpeed]]]]
                minvalue = 0
                maxvalue = 100
                splitnumber = 5
                lineColorUntil = 75, maxvalue          # Beaufort 9
            [[[[windGust]]]]
                minvalue = 0
                maxvalue = 150
                splitnumber = 6
                lineColorUntil = 75, maxvalue
```

hPa and mbar are the same value, so the barometer range stays 970 … 1050.

### Knots

```ini
[StdReport]
    [[Bootstrap]]
        [[[Units]]]
            [[[[Groups]]]]
                group_speed = knot
                group_speed2 = knot2
        [[[LiveGauges]]]
            [[[[windSpeed]]]]
                minvalue = 0
                maxvalue = 50
                splitnumber = 5
                lineColorUntil = 34, maxvalue          # Beaufort 8 (gale)
            [[[[windGust]]]]
                minvalue = 0
                maxvalue = 80
                splitnumber = 8
                lineColorUntil = 34, maxvalue
```

## Ranges for your location

The default ranges are a compromise. Adjust them to the climate of your station, so the needle uses the whole
scale and extreme values still fit. Look at the all-time minimum and maximum on the Stats page, add a margin,
and round to a value that divides well by `splitnumber`.

The temperature range is the most location-dependent. The barometer range depends on altitude **only** if you
display `pressure` (station pressure) instead of `barometer` (reduced to sea level).

### Alpine station (°C)

Cold winters, cool summers:

```ini
[StdReport]
    [[Bootstrap]]
        lang = de
        [[[LiveGauges]]]
            [[[[outTemp]]]]
                minvalue = -30
                maxvalue = 30
                splitnumber = 6
                lineColorUntil = 0, maxvalue
```

### Hot climate (°C)

No frost, hot summers. The color change marks 35 °C instead of the freezing point:

```ini
[StdReport]
    [[Bootstrap]]
        lang = es
        [[[LiveGauges]]]
            [[[[outTemp]]]]
                minvalue = 0
                maxvalue = 50
                splitnumber = 5
                lineColor = '#428bca', '#fc9a04', '#cc0204'
                lineColorUntil = 25, 35, maxvalue
```

### Cold continental climate (°F)

```ini
[StdReport]
    [[Bootstrap]]
        lang = en
        [[[LiveGauges]]]
            [[[[outTemp]]]]
                minvalue = -40
                maxvalue = 100
                splitnumber = 7
                lineColorUntil = 32, maxvalue
```

### Windy coast (m/s)

```ini
[StdReport]
    [[Bootstrap]]
        lang = nl
        [[[LiveGauges]]]
            [[[[windSpeed]]]]
                maxvalue = 40
                splitnumber = 8
                lineColor = '#428bca', '#fcce34', '#b44242'
                lineColorUntil = 13.9, 20.8, maxvalue  # Beaufort 7 and 9
            [[[[windGust]]]]
                maxvalue = 60
                splitnumber = 6
                lineColor = '#428bca', '#fcce34', '#b44242'
                lineColorUntil = 13.9, 20.8, maxvalue
```

## Adding a gauge

Add the observation to `live_gauge_items` and give it a section with all scale options. A new gauge has no
defaults, so set `minvalue`, `maxvalue`, `splitnumber`, `lineColor`, `lineColorUntil` and `decimals`.

### Inside temperature

Unit-dependent, so the range goes into the report section and the list into `[[Defaults]]`:

```ini
[StdReport]
    [[Defaults]]
        [[[LiveGauges]]]
            live_gauge_items = outTemp, inTemp, barometer, windDir, outHumidity, windSpeed, windGust
    [[Bootstrap]]
        lang = de
        [[[LiveGauges]]]
            [[[[inTemp]]]]
                minvalue = 10
                maxvalue = 30
                splitnumber = 4
                lineColor = '#428bca', '#04ba04', '#b44242'
                lineColorUntil = 18, 24, maxvalue
                decimals = 1
```

### UV index

The UV index has no unit, so the whole gauge can go into `[[Defaults]]`. The colors follow the WHO scale:

```ini
[StdReport]
    [[Defaults]]
        [[[LiveGauges]]]
            live_gauge_items = outTemp, barometer, windDir, outHumidity, windSpeed, windGust, UV
            [[[[UV]]]]
                minvalue = 0
                maxvalue = 12
                splitnumber = 6
                lineColor = '#3ea72d', '#fff300', '#f18b00', '#e53210', '#b567a4'
                lineColorUntil = 3, 6, 8, 11, maxvalue
                decimals = 0
```

### An observation from another database

```ini
[StdReport]
    [[Defaults]]
        [[[LiveGauges]]]
            live_gauge_items = outTemp, barometer, windDir, outHumidity, windSpeed, windGust, soilTemp
            [[[[soilTemp]]]]
                data_binding = soil_binding
                data_type = soilTemp1
                minvalue = -10
                maxvalue = 30
                splitnumber = 4
                lineColor = '#428bca', '#b44242'
                lineColorUntil = 0, maxvalue
                decimals = 1
        [[[Labels]]]
            [[[[Generic]]]]
                soilTemp = Soil temperature
```

`data_type` is the column in the database. The gauge name (`soilTemp`) is an identifier. The title is the
label of the gauge name, so define one in `[[[Labels]]] [[[[Generic]]]]` (or set `gaugeName`).

## Removing a gauge

Remove it from `live_gauge_items`. `live_gauge_items = ,` (a comma only, ConfigObj's empty list) removes all
gauges from all pages. To hide the gauges on single pages, see
[Navigation](navigation.md#hiding-gauges-and-station-info-on-a-page).

## Wind direction gauge

`windDir` (and every other observation of the direction group, e.g. `windGustDir`) is a round compass gauge
with a fixed 0 … 360° scale. `minvalue`, `maxvalue`, `splitnumber`, `lineColor` and `lineColorUntil` are
ignored.

| Option | Default | Meaning |
|---|---|---|
| `lineColorN` | `'#428bca'` | Ring color of the northern half |
| `lineColorS` | `'#b44242'` | Ring color of the southern half |
| `directionValuesEnabled` | `false` | `true` shows the compass direction (e.g. `NNW`) instead of degrees |
| `decimals` | `0` | Decimals of the degree value |

The direction labels come from `[Units] [[Ordinates]] directions` of the language file, the N/E/S/W letters
from `[Labels] hemispheres`.

## Wind radar

The wind radar is a polar chart in the gauge panel. It shows the mean wind speed and the maximum gust for the
eight main directions over the Live window. It is disabled by default.

```ini
[StdReport]
    [[Defaults]]
        [[[LiveGauges]]]
            [[[[wind_radar]]]]
                enabled = true
                wind_speed_color = '#428bca'
                wind_gust_color = '#b44242'
```

| Option | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Show the wind radar |
| `wind_speed_color` | `#428bca` | Color of the mean wind speed |
| `wind_gust_color` | `#b44242` | Color of the maximum gust |

- The radar uses `windDir`, `windSpeed` and `windGust`. You don't need to list them in `live_gauge_items`.
- It is treated like a gauge: it is hidden together with the gauges (see
  [Navigation](navigation.md#hiding-gauges-and-station-info-on-a-page)).
- Hovering a direction label shows the values of that direction. Clicking a label pins the tooltip.
- Direction labels come from `[Units] [[Ordinates]] directions`, series names from `[Labels] [[Generic]]`
  `windSpeed` and `windGust`.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Needle stuck at the end of the scale | Range does not fit the display unit, e.g. a °F range with °C values. Set the range in the report section. |
| Range in `[[Defaults]]` has no effect | The language file overrides it. Move it to the report section. |
| Part of the ring is missing | The last `lineColorUntil` value is lower than `maxvalue`. End it with `maxvalue`. |
| Gauge not drawn, or ring colors wrong | `lineColorUntil` has fewer values than `lineColor`, values that do not increase or lie outside the range, or an invalid keyword (logged in the browser console). |
| A gauge is missing | It is not in `live_gauge_items`, it has no section, or `[Charts]` is missing (WeeWX log warning). |
| Gauge empty | No data for the observation in the Live window. Check `data_binding`/`data_type`. |
