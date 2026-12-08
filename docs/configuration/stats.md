# Statistics page

The Stats page shows one table per observation. Each table has one row per aggregate (e.g. high, low,
average) and the columns *Today*, *This week*, *This month*, *This year* and *Since ever*. Below each value
the time of the event is shown, e.g. when the highest temperature of the month was measured.

Everything is configured in `[Stats]`.

## Choosing the tables

```ini
[StdReport]
    [[Defaults]]
        [[[Stats]]]
            stats_items = outTemp, rain, rainRate, barometer, wind, lightning_strike_count
```

`stats_items` sets which tables are shown and in which order. Every entry needs its own section (see
below); entries without a section are ignored. Tables without data in the database (e.g. no lightning
sensor) are hidden automatically.

The skin defines sections for `outTemp`, `rain`, `rainRate`, `barometer`, `wind` and
`lightning_strike_count`. The table header is the observation's label from `[Labels][[Generic]]`.

## Defining a table

Each observation is a section; each aggregate is a subsection. The rows appear in the order of the
subsections.

```ini
[StdReport]
    [[Defaults]]
        [[[Stats]]]
            stats_items = outTemp, rain, rainRate, barometer, wind, lightning_strike_count, outHumidity
            [[[[outHumidity]]]]
                [[[[[max]]]]]
                [[[[[min]]]]]
                [[[[[avg]]]]]
                    show_time = false
```

An empty subsection like `[[[[[max]]]]]` is enough: it shows the row with all defaults.

### Aggregates

Any WeeWX aggregate can be used as the subsection name, as long as it returns one value. Common ones:

| Aggregate | Shows | Built-in label | Time shown |
|---|---|---|---|
| `max` | Highest value | High | yes |
| `min` | Lowest value | Low | yes |
| `avg` | Average | Average | no |
| `sum` | Total | Sum | no |
| `maxmin` | Highest daily minimum | Highest minimum | yes |
| `minmax` | Lowest daily maximum | Lowest maximum | yes |
| `maxsum` | Highest daily total | (set `label`) | yes |
| `minsum` | Lowest daily total | (set `label`) | yes |
| `meanmax`, `meanmin` | Average of the daily maxima / minima | (set `label`) | no |
| `first`, `last` | First / last value | (set `label`) | yes |
| `count` | Number of records | (set `label`) | no |

Aggregates without a built-in label show "Translation missing" unless you set `label`. The time below the
value is only available for the aggregates marked "yes"; for the others `show_time` has no effect.

### Options

| Option | Level | Default | Meaning |
|---|---|---|---|
| `data_binding` | observation | `wx_binding` | Database binding the table reads from |
| `since_ever` | observation, aggregate | `true` | Show the *Since ever* column |
| `show_today` | observation, aggregate | `true` | Show the *Today* column |
| `show_time` | observation, aggregate | `true` | Show the time of the event below the value (only for aggregates that have one, see above) |
| `label` | aggregate | see table above | Row label, translated via `[Texts]` |

`since_ever`, `show_today` and `show_time` set at observation level are the defaults for all aggregates
of that table. An aggregate can override them:

```ini
[[[[barometer]]]]
    since_ever = false          # no "Since ever" column for all rows...
    [[[[[max]]]]]
        since_ever = true       # ...except for this one
    [[[[[min]]]]]
```

`show_today = false` makes sense for daily aggregates like `maxmin` or `maxsum`: today's day is not yet
complete, so the value would just be the current value.

## Row labels and translations

The label of a row is translated through `[Texts]` of the language file. The built-in labels (High, Low,
Average, Sum, Highest minimum, Lowest maximum) are translated in all language files that ship with the
skin. For your own label, add the translation to `[Texts]` of each report:

```ini
[StdReport]
    [[Defaults]]
        [[[Stats]]]
            [[[[outTemp]]]]
                [[[[[meanmax]]]]]
                    label = Average daily high
                    show_today = false
    [[Bootstrap-de]]
        [[[Texts]]]
            Average daily high = Mittleres Tagesmaximum
```

Without a translation the label text itself is shown.

## Observations from another database

Set `data_binding` for observations that are stored in another database, e.g. from an extension that
writes to its own binding:

```ini
[StdReport]
    [[Defaults]]
        [[[Stats]]]
            stats_items = outTemp, rain, rainRate, barometer, wind, p_rain
            [[[[p_rain]]]]
                data_binding = extra_binding
                [[[[[sum]]]]]
                    since_ever = false
                [[[[[maxsum]]]]]
                    show_today = false
                    label = Maximum daily rainfall
```

The binding must be defined in `[DataBindings]` of weewx.conf, and the aggregate must be supported by that
database. Daily aggregates like `maxsum` or `maxmin` need daily summaries, i.e. a database managed by
`weewx.manager.DaySummaryManager`.

The table header comes from `[Labels][[Generic]]`. Add a label for new observation types, otherwise the
raw name (e.g. `p_rain`) is shown:

```ini
[StdReport]
    [[Defaults]]
        [[[Labels]]]
            [[[[Generic]]]]
                p_rain = Rain (Piezo)
```

## Removing rows and tables

To remove a **table**, leave it out of `stats_items`.

To remove a **row** that is defined in the skin, replace its subsection with a plain value. A value
replaces a section when WeeWX merges weewx.conf into skin.conf, and the page ignores everything that is
not a section:

```ini
[StdReport]
    [[Defaults]]
        [[[Stats]]]
            [[[[outTemp]]]]
                avg = none       # removes the "Average" row of the skin's outTemp table
```

## Time formats

The time below a value is formatted with these keys in `[Units][[TimeFormats]]`:

| Key | Used for |
|---|---|
| `daily_ext_day`, `daily_ext_week`, `daily_ext_month`, `daily_ext_year`, `daily_ext_since_ever` | `max`, `min`, `maxmin`, `minmax` |
| `daily_aggr_day`, `daily_aggr_week`, `daily_aggr_month`, `daily_aggr_year`, `daily_aggr_since_ever` | `maxsum`, `minsum` |

The suffix is the column: `_day` (*Today*), `_week`, `_month`, `_year`, `_since_ever`. A missing key falls
back to the time (`%X`) for *Today* and the date (`%x`) for the other columns. For `max`/`min` the exact time is meaningful
(`'%x, %X'`); for daily aggregates only the day is (`%x`). Example for a 24-hour clock without seconds:

```ini
[StdReport]
    [[Defaults]]
        [[[Units]]]
            [[[[TimeFormats]]]]
                daily_ext_day     = %H:%M
                daily_ext_week    = %H:%M (%A)
                daily_ext_month   = '%x, %H:%M'
                daily_ext_year    = '%x, %H:%M'
                daily_ext_since_ever = '%x, %H:%M'
```

Some language files (e.g. German) set their own formats. Because the language file overrides
`[[Defaults]]`, put such settings into the report section (e.g. `[[Bootstrap-de]]`) if they must win
(see [Fundamentals](fundamentals.md#why-this-order-matters)).

`first` and `last` use the default WeeWX time format.

## Troubleshooting

| Symptom | Cause |
|---|---|
| A table is missing | Not in `stats_items`, no section for it, or no data in the database/binding |
| "Translation missing" | Aggregate without built-in label and without `label` |
| The header shows the raw name | No entry in `[Labels][[Generic]]` |
| A cell shows template code or an error text instead of a value | The aggregate does not exist or is not supported by the database (e.g. daily aggregates without daily summaries). Check the WeeWX log. |
| Option has no effect | Wrong bracket depth: obs sections in weewx.conf are at `[[[[...]]]]` under `[[Defaults]]` (see [Fundamentals](fundamentals.md#bracket-depth)) |
