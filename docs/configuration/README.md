# Configuring the Bootstrap skin

This guide explains how to configure the fuzzy-archer **Bootstrap** skin for WeeWX. It covers the current
version only, which requires WeeWX 5.5 or newer.

## The golden rule: change only `weewx.conf`

The skin ships with `skins/Bootstrap/skin.conf` and the language files in `skins/Bootstrap/lang/`. **Do not
edit them.** They are replaced on every upgrade and your changes would be lost. Put every customization into
`weewx.conf`, below `[StdReport]`:

```ini
[StdReport]
    [[Defaults]]
        # settings shared by all reports (all languages)
    [[Bootstrap]]
        skin = Bootstrap
        enable = true
        lang = en
        HTML_ROOT = /var/www/html/weather
        # settings of this report only (gauge ranges, units, ...)
```

When WeeWX generates the report, it merges these settings over `skin.conf`. Write only the options you want
to change. Everything else keeps its default.

> In `weewx.conf` every skin section needs **one more pair of brackets** than in `skin.conf`. `[LiveGauges]`
> becomes `[[[LiveGauges]]]` in a report section, `[[outTemp]]` becomes `[[[[outTemp]]]]`, and so on.

Read [Fundamentals](fundamentals.md) first. It explains the merge order and why some settings belong in
`[[Defaults]]` and others in the report section.

## Contents

| Page | What it covers |
|---|---|
| [Fundamentals](fundamentals.md) | Merge order, `[[Defaults]]` vs. report section, languages, units, texts, footer, news, extra CSS/JS |
| [Gauges](gauges.md) | `[LiveGauges]`: ranges, colored ring (`lineColor`/`lineColorUntil`), ticks, unit systems, climate, wind radar |
| [Charts](charts.md) | `[Charts]`: Live!, Day, Week, Month, Year, series options, per-view overrides |
| [Station info](station-info.md) | `[StationInfo]`: info items, image carousel, lightbox |
| [Navigation](navigation.md) | `[Navigation]`: menu, submenus, custom pages, hiding gauges and station info per page |
| [History](history.md) | `[HistoryReport]` and `[HistoryColors]`: color-coded month/year tables |
| [Stats](stats.md) | `[Stats]`: the statistics page |
| [MQTT](mqtt.md) | Live data: broker connections, topics, payload keys |

The data file formats and the complete chart option reference are in the
[history data contract](../historic-data-contract.md).

## A complete example

One English report with metric units, km/h for wind, a custom footer, a news item and gauge ranges for a
temperate climate:

```ini
[StdReport]
    [[Defaults]]
        [[[Texts]]]
            "Footer text" = "Weather station Example Town"
        [[[News]]]
            [[[[2026-12-01]]]]
                header = "New anemometer"
                body = "The anemometer was replaced today."

    [[Bootstrap]]
        skin = Bootstrap
        enable = true
        lang = en
        unit_system = metricwx
        HTML_ROOT = /var/www/html/weather
        [[[Units]]]
            [[[[Groups]]]]
                group_speed = km_per_hour
                group_speed2 = km_per_hour2
        [[[LiveGauges]]]
            [[[[outTemp]]]]
                minvalue = -20
                maxvalue = 40
                splitnumber = 6
                lineColorUntil = 0, maxvalue
            [[[[barometer]]]]
                minvalue = 970
                maxvalue = 1050
                splitnumber = 4
                lineColorUntil = 1013, maxvalue
            [[[[windSpeed]]]]
                maxvalue = 100
                splitnumber = 5
                lineColorUntil = 62, maxvalue
            [[[[windGust]]]]
                maxvalue = 150
                splitnumber = 6
                lineColorUntil = 75, maxvalue
```

`lang = en` selects the US unit system. `unit_system = metricwx` in the same section overrides it, and
`[[[Units]]]` overrides single groups on top of that. The gauge ranges must match the resulting display units
(°C, mbar, km/h). See [Gauges](gauges.md).

Restart WeeWX after changing `weewx.conf`. The changes appear with the next report run.
