# Fundamentals

This page explains how WeeWX builds the configuration of a Bootstrap report and where to put your settings.
The other pages build on it.

## Where WeeWX reads the configuration from

For every report WeeWX builds one configuration dictionary. It merges these sources in order, and a later
source overrides an earlier one:

| Order | Source | Notes |
|---|---|---|
| 1 | WeeWX built-in defaults | Units (US unit system), labels, time formats |
| 2 | `skins/Bootstrap/skin.conf` | The skin defaults. Do not edit. |
| 3 | `weewx.conf` `[StdReport]` `[[Defaults]]` | Settings for all reports |
| 4 | Language file and unit system selected in the report section | `lang = de` merges `lang/de.conf` **at this point** |
| 5 | `weewx.conf` `[StdReport]` `[[<report>]]` | Settings for this report only |

Steps 4 and 5 both come from the report section. When a section (Defaults or report) contains `lang`, WeeWX
merges the language file first, then `unit_system` if present, then the rest of that section.

### Why this order matters

Every Bootstrap language file sets more than texts:

- `unit_system`: `us` for `en`, `metric` for `zh`, `metricwx` for all other languages.
- `[LiveGauges]`: ranges for the `outTemp`, `barometer`, `windSpeed` and `windGust` gauges that match its unit
  system.
- `[Charts]`: a few `decimals`.
- `[Units]` labels, ordinal directions and time formats, `[Labels]` and `[Texts]`.

You normally set `lang` in the report section, so the language file is merged **after** `[[Defaults]]`. Any
of these settings that you put into `[[Defaults]]` is overridden by the language file. For example, a gauge
range or a `[[[[Groups]]]]` unit in `[[Defaults]]` has no effect with `lang = de` in the report section.

**Rule of thumb:**

| Put into the report section `[[<report>]]` | Put into `[[Defaults]]` |
|---|---|
| `lang`, `locale`, `unit_system`, `HTML_ROOT` | Settings shared by all languages |
| `[[[Units]]]` overrides (groups, labels, time formats) | `[[[JSONGenerator]]]` / MQTT connections |
| `[[[LiveGauges]]]` ranges (`minvalue`, `maxvalue`, `splitnumber`, `lineColorUntil`) | Item lists (`live_gauge_items`, `chart_items`, `stats_items`, ...) |
| Texts that differ per language | `[[[Navigation]]]`, `[[[StationInfo]]]`, `[[[HistoryReport]]]`, `[[[HistoryColors]]]`, `[[[Stats]]]`, new gauges and charts |

With only one report, you can put everything into the report section. That is always safe.

## Bracket depth

A section that is at level 1 in `skin.conf` is at level 3 in `weewx.conf`:

| skin.conf | weewx.conf |
|---|---|
| `[LiveGauges]` | `[StdReport]` → `[[Bootstrap]]` → `[[[LiveGauges]]]` |
| `[[outTemp]]` | `[[[[outTemp]]]]` |
| `[[[outTemp]]]` (a chart series) | `[[[[[outTemp]]]]]` |

The same applies below `[[Defaults]]`. Indentation does not matter to WeeWX. Only the brackets count. Indent
anyway, because it makes the file readable.

## How merging works

- **Options** (`key = value`) replace the default value. Lists like `chart_items = a, b, c` are a single
  option, so they are replaced as a whole. Repeat the complete list when you add or remove an item.
- **Sections** are merged. A section that you write in `weewx.conf` adds to or overrides the section with the
  same name in `skin.conf`. It does not replace it. You cannot delete a section or an option from
  `skin.conf`, but you never need to. Every feature is switched on by an item list (`live_gauge_items`,
  `chart_items`, `stats_items`, `history_items`, `station_info_items`, `navigation_items`, `image_items`).
  Remove the item from the list and its section is ignored.
- A new item needs its own section **and** an entry in the item list.

```ini
[StdReport]
    [[Defaults]]
        [[[LiveGauges]]]
            # remove windGust, add UV (section below)
            live_gauge_items = outTemp, barometer, windDir, outHumidity, windSpeed, UV
            [[[[UV]]]]
                minvalue = 0
                maxvalue = 12
                splitnumber = 6
                lineColor = '#3ea72d', '#fff300', '#f18b00', '#e53210', '#b567a4'
                lineColorUntil = 3, 6, 8, 11, maxvalue
                decimals = 0
```

## Language and locale

| Option (report section) | Meaning |
|---|---|
| `lang` | Language file in `skins/Bootstrap/lang/`, e.g. `en`, `de`, `fr`, `it`, `nl`, `no`, `zh` |
| `locale` | Locale for date and number formatting, e.g. `en_GB`, `de_AT` (the language file proposes one) |
| `unit_system` | `us`, `metric` or `metricwx`. Overrides the unit system of the language file. |

The locale must be installed on the system. Run `locale -a` to see which ones are installed.

WeeWX sets the process locale from `lang` while a report runs. A plain language code like `en` is no valid
locale on most systems, so WeeWX falls back to the system locale. Without help, an English report on a German
system would show `Montag` and `44,8°F`. The skin therefore switches to `locale` for its own report, trying
`<locale>.UTF-8`, `<locale>.utf8` and `<locale>` in that order. It keeps the locale WeeWX has set only if
`lang` is already a full locale (e.g. `lang = en_GB.UTF-8`). If `locale` is not installed, the log shows a
warning and the system locale stays active. Install the missing locale, e.g. `sudo locale-gen en_US.UTF-8` on
Debian/Ubuntu.

## Units

The display units come from the unit system and from `[[[Units]]]` → `[[[[Groups]]]]`. Override single groups
in the **report section**:

```ini
[StdReport]
    [[Bootstrap]]
        lang = de
        [[[Units]]]
            [[[[Groups]]]]
                group_speed = km_per_hour
                group_speed2 = km_per_hour2
                group_pressure = hPa
```

What follows the units:

- **Charts and stats** follow the display units automatically.
- **Gauges** do not. `minvalue`, `maxvalue` and `lineColorUntil` are numbers in the display unit. Adjust the
  gauge ranges whenever you change a unit. See [Gauges](gauges.md).
- **History colors** are defined per unit. The skin ships colors for the common units, see
  [History](history.md).

Unit labels and time formats can be overridden in the same section, below `[[[[Labels]]]]` and
`[[[[TimeFormats]]]]`.

## Texts and labels

| Section | Used for |
|---|---|
| `[[[Texts]]]` | All fixed texts of the pages: headings, buttons, navigation texts, stats labels, history table headers, footer |
| `[[[Labels]]]` `[[[[Generic]]]]` | Names of observations, e.g. `outTemp = Outside temperature`. Used by charts, gauges, stats and history. |

A text is looked up by its English key. If the key is missing, the key itself is shown. To translate or
rename a text, set the key in the report section (texts usually differ per language):

```ini
[StdReport]
    [[Bootstrap]]
        lang = en
        [[[Texts]]]
            "Footer text" = "Example Town weather station, 450 m above sea level"
            "The Weather" = "Current weather"
        [[[Labels]]]
            [[[[Generic]]]]
                outTemp = Air temperature
                UV = UV index
```

### Footer

The footer shows the skin version and a link to WeeWX. Set the text `"Footer text"` to replace it with your own
text. HTML is allowed.

## Multiple languages

Create one report per language. Each report needs its own `HTML_ROOT`. Put `[[[TranslationLinks]]]` into
`[[Defaults]]` to show a language menu in the navigation bar. Each entry is a menu text and the URL of that
report's directory. The current page name is appended.

```ini
[StdReport]
    [[Defaults]]
        [[[TranslationLinks]]]
            English = /weather/en
            Deutsch = /weather/de
    [[Bootstrap]]
        skin = Bootstrap
        enable = true
        lang = en
        HTML_ROOT = /var/www/html/weather/en
    [[BootstrapDE]]
        skin = Bootstrap
        enable = true
        lang = de
        HTML_ROOT = /var/www/html/weather/de
        [[[Charts]]]
            generate = false
            data_url = ../en/historic_data
```

`generate = false` with `data_url` makes the second report display the chart data files of the first one
instead of generating them a second time. `data_url` must be relative to the report's pages. Both reports must
use the same chart configuration. This includes `generate_history`: the displaying report shows the period
picker and the previous/next buttons only if its own `generate_history` is `true`. Put `generate_history = true`
into `[[Defaults]] [[[Charts]]]` rather than into the generating report only. See [Charts](charts.md).

## News

The News page shows the items of the `[[[News]]]` section. Each subsection is one item. Its name is shown as
the date. Once you define an item, the built-in dummy item is hidden.

```ini
[StdReport]
    [[Defaults]]
        [[[News]]]
            [[[[2026-12-01]]]]
                header = "New anemometer"
                body = "The anemometer was replaced today."
                img_src = "images/anemometer.jpg"   # optional
                img_alt = "New anemometer"
                img_title = "The new anemometer"
```

## Extras

| Option in `[[[Extras]]]` | Default | Meaning |
|---|---|---|
| `location_href` | `#` | Link of the station name in the navigation bar (empty: the WeeWX `station_url`) |
| `extra_css` | | Additional CSS files from the `css/` folder of the report, comma-separated |
| `extra_js` | | Additional JavaScript files from the `js/` folder of the report, comma-separated |

```ini
[StdReport]
    [[Defaults]]
        [[[Extras]]]
            location_href = https://www.example.com/about-the-station
            extra_css = custom.css
```

Put your files into `skins/Bootstrap/css/` or `skins/Bootstrap/js/`. The skin copies these folders to the
report directory. Keep a copy of your own files, because an upgrade may replace the skin directory.

## Checklist when something does not work

- Check the bracket depth.
- Check whether the option is overridden later in the merge order, e.g. by the language file.
- Check that a new item is listed in its item list.
- Check the WeeWX log. The skin logs configuration problems as warnings.
- Restart WeeWX after editing `weewx.conf`.
