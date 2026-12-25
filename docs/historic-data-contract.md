# Period views: data contract (schema version 1)

This document is the binding contract between the backend (`bin/user/history*.py`) and the
frontend period views **Day / Week / Month / Year**. All views, including `Live!`, are configured in
the section `[Charts]` (§6); the Live view gets its data from `weewxData.json` (§8.1) and MQTT, not
from the period files.

Reference: WeeWX 5.5.2. Machine-readable schemas: `docs/schemas/*.schema.json`.

## 1. Time semantics

### 1.1 Units and time zone

* All timestamps in all files are **Unix epoch seconds (UTC), integers** (`"time_unit": "s"`).
  The frontend multiplies by 1000 for ECharts/Luxon.
* The station time zone is the **time zone of the WeeWX host process**. WeeWX itself computes all
  calendar spans (`archiveDaySpan`, `archiveWeekSpan`, daily summaries) in process local time,
  so the period views use the same zone. The IANA name is detected with `tzlocal`
  (as `jsonengine.py` already does). If no IANA name is available, a warning is logged, the
  backend still uses host local time and `timezone.name` is `null`; the frontend then falls back
  to the UTC offsets in `timezone.transitions`.
* Every file carries `timezone.transitions`: `[[epoch, utc_offset_seconds], ...]`, the first entry
  at (or before) `axis.start`, followed by every offset change inside the axis range. Ambiguous
  local times (DST fall-back) are therefore always identifiable via epoch + offset.

### 1.2 WeeWX record selection semantics

A WeeWX archive record with timestamp `ts` and `interval` (minutes) describes the interval
`(ts - interval*60, ts]`. WeeWX aggregates (`weewx.xtypes.ArchiveTable`) select
`dateTime > start AND dateTime <= stop`; daily summaries (`DailySummaries`) are built with the
same rule (`archiveDaySpan`: a record exactly at midnight belongs to the previous day).

**Every span in this contract is half-open on the left: `(start, end]`.** A record exactly at a
boundary belongs to the interval/period that *ends* at that boundary. No record is counted twice.

### 1.3 Calendar periods

| period | id format | span |
|---|---|---|
| `day` | `yyyyMMdd` | local midnight → next local midnight |
| `week` | `yyyyMMdd` = local **start** date | local 00:00 of the configured first weekday → same weekday next week |
| `month` | `yyyyMM` | local 00:00 on the 1st → 1st of next month |
| `year` | `yyyy` | local 00:00 on Jan 1st → Jan 1st of next year |

* First weekday = WeeWX `[Station] week_start` (`weewx.station.StationInfo.week_start`,
  0 = Monday … 6 = Sunday, default 6). Encoded in files and manifest as that integer. There is no
  separate skin option. ISO week numbers are never used.
* Boundaries are computed from local calendar dates, never by adding 86400/604800 seconds;
  23 h / 25 h days are normal.
* If local 00:00 does not exist on a date (DST gap at midnight), the period starts at the first
  existing local instant after the gap.
* A calendar period is *completed* when `now >= period end`. It is written to the immutable
  history by the first successful run after its end, from archive data (a running file is never
  renamed).

### 1.4 Rolling windows

`week` / `month` / `year` rolling windows: `window.end = generation time`,
`window.start = window.end - N * 86400` with N = 8 / 32 / 367. DST does not change the duration.
No rounding to midnight. Rolling windows are not aligned to `week_start`.

### 1.5 Aggregation grids

Resolution codes (string, used in config and files):

| code | local boundaries |
|---|---|
| `native` | none – archive records as stored (each point = one record) |
| `PT5M` | every local hh:00, :05, …, :55 |
| `PT10M` | every local hh:00, :10, …, :50 |
| `PT15M` | every local hh:00, :15, :30, :45 |
| `PT30M` | every local hh:00, :30 |
| `PT1H` | every full local hour |
| `PT2H` | local 00:00, 02:00, …, 22:00 |
| `PT3H` | local 00:00, 03:00, …, 21:00 |
| `PT6H` | local 00:00, 06:00, 12:00, 18:00 |
| `P1D` | local midnight → next local midnight (calendar day, *not* 86400 s) |

* Boundaries are local wall-clock times, independent of generation time, window start or first
  record. Non-existent local boundaries (spring-forward) are skipped; repeated local boundaries
  (fall-back) are both emitted and distinguished by epoch. Actual bucket durations can therefore
  differ from the nominal duration.
* `weeutil.weeutil.intervalgen` is **not** used: in 5.5.2 it merges the repeated hour on
  fall-back and starts at the given timestamp. The backend generates boundaries itself and calls
  `weewx.xtypes.get_aggregate(obs_type, TimeSpan(start, end), aggregate_type, db_manager)` for
  every bucket. For `P1D` buckets (midnight-aligned) WeeWX automatically uses the daily summaries.
* Edge buckets are never truncated: every bucket that intersects the axis range is computed
  over its full nominal span, even if part of it lies outside the window (example: window start
  10:07 with `PT15M` → first bucket `(10:00, 10:15]`). The frontend clips only the drawing.
* A bucket with `end > coverage.last` in a running file is *provisional* (flag `1`). It keeps its
  nominal bounds and contains only records available at generation time. No future values are
  generated.

### 1.6 Statistics

Period statistics are computed server-side with `get_aggregate` over **exactly** the period
(calendar) or the window (rolling), `(start, end]` – never over the extended edge buckets and
never from chart points. Exception: `min`/`max` (with their times) of observations that have a
daily summary table (`<table>_day_<obs>`) come from the daily summaries, so they include the LOOP
highs/lows. The span is widened to the local midnights around `(start, end]`: a running calendar
period uses its full nominal span (today's summary contains the data so far), and a rolling window
includes its first, partial day completely, so the extreme time may lie up to one day before
`axis.start`. Observations without a daily summary keep the exact span.

## 2. Files and directory layout

All paths are relative to the **data root** = `<HTML_ROOT of the generating report>/historic_data/`.

```text
historic_data/
  manifest.json                    index, written by the backfill worker (mutable, plain JSON)
  manifest/day/yyyy.json           segment: all days of local year yyyy
  manifest/week/yyyy.json          segment: all weeks whose start date is in year yyyy
  manifest/month/yyyy.json         segment: all months of year yyyy
  manifest/year/all.json           segment: all years
  current.json                     references to mutable files, written by the report generator
  current/day.json.gz              running calendar day   (mutable)
  current/week.json.gz             running calendar week  (mutable)
  current/month.json.gz            running calendar month (mutable)
  current/year.json.gz             running calendar year  (mutable)
  rolling/week.json.gz             rolling 8 days          (mutable)
  rolling/month.json.gz            rolling 32 days         (mutable)
  rolling/year.json.gz             rolling 367 days        (mutable)
  day/yyyyMMdd.json.gz             completed periods (immutable)
  week/yyyyMMdd.json.gz
  month/yyyyMM.json.gz
  year/yyyy.json.gz
```

* **One file per period** containing all series and the sun events (decision E8). This replaces
  the `…_{obs_type}.json` layout of the original specification. File names consist only of
  validated period ids (`^\d{4}$`, `^\d{6}$`, `^\d{8}$`); series keys never appear in paths, so path
  traversal and name collisions cannot occur.
* Period files are gzip-compressed JSON (UTF-8). The frontend checks the gzip magic bytes
  `1f 8b`; if the web server already removed the encoding, the body is parsed as plain JSON.
* All writes are atomic: temporary file → flush/fsync → `os.replace`. Temporary files of published
  files are created in the unpublished `<state dir>/tmp` (see below), so report uploads (FTP, rsync)
  never see partial files. `os.replace` requires the state dir to be on the same file system as
  `HTML_ROOT`; otherwise the target directory is used as fallback and a warning is logged (set
  `[Charts] state_root` accordingly, e.g. with separate Docker volumes).
  Order: data file → manifest segment → `manifest.json` (resp. `current.json`).
* `rev` everywhere = first 12 hex chars of the SHA-1 of the written (compressed) bytes. The
  frontend fetches `…?r=<rev>`; a regenerated file gets a new `rev`, which invalidates browser
  and HTTP caches.
* Worker state, retry counters and locks are **not** published. They live in
  `<WEEWX_ROOT>/<SQLITE_ROOT>/fuzzy_archer/<hash of absolute data root>/` (same base directory
  the skin already uses for the skyfield ephemeris), overridable with `[Charts] state_root`.

## 3. Period file (`period-v1.schema.json`)

Same structure for completed, current and rolling files.

```jsonc
{
  "schema_version": 1,
  "time_unit": "s",
  "kind": "calendar",               // "calendar" | "rolling"
  "period": "week",                 // day | week | month | year
  "period_id": "20261115",          // null for rolling
  "state": "complete",              // see 3.1
  "week_start": 6,                  // only for period == "week" (calendar and rolling)
  "timezone": {"name": "Europe/Berlin", "transitions": [[1763161200, 3600]]},
  "generated": 1763820000,
  "period_span": {"start": 1763161200, "end": 1763766000},   // calendar period or rolling window, (start, end]
  "axis": {"start": 1763161200, "end": 1763766000},          // visible x range (= period_span)
  "coverage": {                     // archive records inside (period_span.start, min(period_span.end, generated)]
    "first": 1763161500, "last": 1763766000,
    "records": 2016, "expected": 2016, "archive_interval": 300
  },
  "unit_system": 1,                 // WeeWX unit system of the database (1 US, 16 METRIC, 17 METRICWX)
  "observations": {
    "wx_binding/outTemp": {
      "data_binding": "wx_binding", "data_type": "outTemp",
      "unit": "degree_F", "group": "group_temperature",
      "count": 2016,
      "stats": {"min": [12.3, 1763190000], "max": [55.1, 1763230000], "avg": 33.4}
    }
  },
  "series": {
    "wx_binding/outTemp/avg/PT15M": {
      "observation": "wx_binding/outTemp",
      "aggregate_type": "avg",
      "resolution": "PT15M",
      "unit": "degree_F", "group": "group_temperature",
      "points": [[1763161200, 1763162100, 33.1], [1763162100, 1763163000, null]]
    }
  },
  "sun_events": [[1763161200, 1.0, "start"], [1763185000, 0.5, "rising"]],
  "errors": []
}
```

`coverage.first`/`last` are `null` if the span contains no record. `errors` is always empty in
published files (reserved for diagnostics).

### 3.1 `state`

| value | meaning | immutable? |
|---|---|---|
| `complete` | completed period, generated without technical error, no archive gaps | yes |
| `gaps` | completed period, generated without technical error, real archive gaps | yes |
| `running` | current calendar period or rolling window | no |

Technically failed generations are **never published** (state (c) of the specification exists
only in the worker state and as manifest status `error`). A series whose query failed makes the
whole period fail; it is never written as a gap. Exception: a series or observation whose type or
aggregation the database does not support (WeeWX `UnknownType`/`UnknownAggregation`, e.g. a
configured observation without a database column) is a configuration problem. It is omitted from the
file with a logged warning; after adding the column, use `python -m user.historyregen --series <type>`
to fill it into completed periods.

`gaps` ⇔ the percentage of missing archive records is greater than `[Charts] gap_threshold`
(default `1`, valid range `0..100`), with
`expected = floor((min(end, generated) - start) / archive_interval)` and `archive_interval`
= most frequent record `interval` in the span, in seconds.
Changing `gap_threshold` does not update already-published completed periods; regenerate them with
`python -m user.historyregen --period all` to apply the new threshold to the full history.

### 3.2 Keys

* **Observation key** = `<data_binding>/<data_type>`.
* **Series key** = `<data_binding>/<data_type>/<aggregate_type>/<resolution>`; for `native`
  series `aggregate_type` is `none`. The key contains every parameter that affects the
  computation, so identical series used by several charts are stored once (decision E26:
  keys derive from `[Charts]`, not from the raw obs_type).
* Wind direction is aggregated vectorially: `data_type = wind`, `aggregate_type = vecdir`
  (WeeWX `ArchiveTable`/`DailySummaries` `vecdir` on observation `wind`), unit group
  `group_direction`.

### 3.3 Points

`[start, end, value]` or `[start, end, value, 1]`:

* `(start, end]` = nominal bucket span (aggregated series) or `(ts - interval*60, ts]` of the
  archive record (`native`). The point is located at `end`; bars span `start…end`.
* `value` = number in the database unit (`unit`) or `null` (no data). No `NaN`/`Infinity`.
* 4th element `1` = provisional bucket (`end > coverage.last` in a running file).
* Points are sorted by `start`; aggregated series contain every bucket intersecting `axis`
  (including empty ones), native series only existing records.

### 3.4 Units

Values are stored in the database unit system (what `get_aggregate` returns). `unit` / `group`
are WeeWX names. The frontend converts with `units.js`: target unit =
`weewxData.units.Groups[group]`, function `window[unit + "_To_" + target]`; equal units are
not converted.

### 3.5 Statistics

`observations.*.stats` contains the configured statistics (§6.2):
`min`/`max` as `[value, epoch]` (WeeWX `min`/`mintime`, `max`/`maxtime`), `avg`, `sum` as numbers
and `vecavg`/`vecdir` for wind. Missing → `null`. Span = `period_span` (`min`/`max`: daily summary
span, §1.6).
`stat_units` (optional) maps a statistic to `[unit, group]` when its unit differs from the
observation unit (e.g. `vecavg` = wind speed for the observation `wind` or `windDir`).
`vecavg`/`vecdir` of `windDir`/`windSpeed` are computed on the WeeWX observation `wind`.
`count` = number of non-null values of the observation in `period_span`.

### 3.6 Sun events

Only for `day` and `week` (calendar and rolling) when `show_daynight = true`; otherwise `[]`.

* Computed with `user.sunevents.compute_sun_events(axis.start, axis.end, lon, lat, elev, path,
  ephemeris, transition_angle)` for the station position and the actual axis range. It uses
  skyfield (`SunEvents`) when installed; without skyfield, or when skyfield fails (e.g. ephemeris
  download), `ApproxSunEvents` approximates the sun position (Astronomical Almanac low-precision
  formula, no dependencies; event times within about 20 s of skyfield).
* `[epoch, darkening_extent, type]`, `darkening_extent` in `0…1` with the same formula as
  `jsonengine.get_day_night_events`, `type` ∈ `start, rising, setting, transit, antitransit, end`.
  The `start` event carries the sun altitude at `axis.start`, so the state at the left edge is
  explicit (no "day until the first event" error). Days without sunrise/sunset simply contain no
  rising/setting events.

## 4. `current.json` (`current-v1.schema.json`)

Written by the report generator after the mutable files.

```jsonc
{
  "schema_version": 1,
  "generated": 1763820000,
  "week_start": 6,
  "current": {
    "day":   {"period_id": "20261122", "file": "current/day.json.gz",   "rev": "…", "generated": 1763820000, "refresh": 300},
    "week":  {"period_id": "20261115", "file": "current/week.json.gz",  "rev": "…", "generated": 1763818200, "refresh": 3600},
    "month": {"period_id": "202611",   "file": "current/month.json.gz", "rev": "…", "generated": 1763812800, "refresh": 10800},
    "year":  {"period_id": "2026",     "file": "current/year.json.gz",  "rev": "…", "generated": 1763805600, "refresh": 21600}
  },
  "rolling": {
    "week":  {"file": "rolling/week.json.gz",  "rev": "…", "generated": 1763818200, "refresh": 3600},
    "month": {"file": "rolling/month.json.gz", "rev": "…", "generated": 1763812800, "refresh": 10800},
    "year":  {"file": "rolling/year.json.gz",  "rev": "…", "generated": 1763805600, "refresh": 21600}
  }
}
```

`refresh` (seconds) = configured generation interval; the browser uses it as poll interval.
For `day` with `refresh = 0` it is the archive interval. Due-ness is checked against
`generated`, not against the number of report runs.

## 5. Manifest (`manifest-v1.schema.json`)

Written only by the backfill/regeneration worker (single writer, under the worker lock).

### 5.1 Index `manifest.json`

```jsonc
{
  "schema_version": 1,
  "generated": 1763820000,
  "week_start": 6,
  "archive": {"first": 1420070700, "last": 1763820000},
  "backfill": {"state": "running", "done": 3120, "total": 4380, "updated": 1763820000},
  "segments": {
    "day":   {"2026": "rev", "2025": "rev"},
    "week":  {"2026": "rev"},
    "month": {"2026": "rev"},
    "year":  {"all": "rev"}
  }
}
```

`backfill.state` ∈ `idle | running | done | error`. The frontend reloads a segment only when its
`rev` changed.

### 5.2 Segment `manifest/<period>/<key>.json`

```jsonc
{
  "schema_version": 1,
  "period": "day",
  "segment": "2026",
  "entries": {
    "20261118": {"s": "ok",    "rev": "3f2a9c01b7de", "file": "day/20261118.json.gz"},
    "20261119": {"s": "gaps",  "rev": "…", "file": "day/20261119.json.gz", "missing": ["wx_binding/UV"]},
    "20261120": {"s": "error", "tries": 3},
    "20261121": {"s": "nodata"},
    "20261122": {"s": "pending"}
  }
}
```

| `s` | calendar | loadable |
|---|---|---|
| `ok` | available | yes |
| `gaps` | available (missing data shown as gaps) | yes |
| `pending` | in generation, disabled | no |
| `nodata` | no data, disabled | no |
| `error` | error marker, disabled; after `max_retries` only `historyregen` retries | no |
| `incompatible` | "regeneration required", disabled | no |

* Only `ok`/`gaps` carry `file` and `rev`. `missing` lists observation keys of the current
  configuration without data (or absent) in that period; a period is selectable if at least one
  observation needed by the view has data.
* Completed periods between `archive.first` and now without an entry are treated as `pending`;
  the worker writes explicit `nodata` entries (determined from the archive, not from missing
  files). The running period of each type is never listed (it is in `current.json`).
* `incompatible`: file `schema_version` ≠ current, or week files with `week_start` ≠ current
  `week_start`. The worker never overwrites these automatically; `historyregen` does.
  After a change of `week_start` all week entries are marked `incompatible` until regenerated;
  the manifest never mixes old and new week boundaries (old ids are removed on regeneration).
* Uploads (FTP/rsync) happen with the next report cycle. A `404` for a referenced file is
  treated as "temporarily unavailable" and retried with backoff.

## 6. Configuration `[Charts]`

One section for all views (`live`, `day`, `week`, `month`, `year`). **Breaking change:** the former
section `[LiveCharts]` is ignored; if it is still present (skin.conf, weewx.conf or a language file),
a warning is logged once per report. Move its charts into `[Charts]` (`live_chart_items` →
`chart_items`; Live-only differences become `[[[[live]]]]` overrides, see below).

```ini
[Charts]
    chart_items = outTemp, barometer, rain, outHumidity, wind, windDir
    generate = true             # false: this report only displays data of another report
    generate_history = false    # bundled Bootstrap default: current day + rolling windows only
    data_url = historic_data    # URL of the data root relative to this report's pages (E22)
    show_daynight = true        # live/day/week only
    transition_angle = 8
    gap_threshold = 1           # tolerated missing archive records before status "gaps" (%; 0..100)
                                # Changing it requires: python -m user.historyregen --period all
    state_root =                # default <WEEWX_ROOT>/<SQLITE_ROOT>/fuzzy_archer
    max_retries = 3             # then manifest status "error"
    retry_backoff = 600         # seconds, doubled per try
    backfill_pause = 0.02       # seconds sleep after each period (load limiting)
    [[refresh]]                 # generation interval of current + rolling files, seconds
        day = 0                 # 0 = every report run
        week = 3600
        month = 10800
        year = 21600
    [[defaults]]                # view defaults
        line_aggregate_type = avg   # default aggregation for non-native line/scatter series
        [[[live]]]
            line = native
            bar = PT30M             # P1D is not allowed for live
        [[[day]]]
            line = native
            bar = native
        [[[week]]]
            line = PT15M
            bar = PT1H
        [[[month]]]
            line = PT2H
            bar = P1D
        [[[year]]]
            line = P1D
            bar = P1D
    [[outTemp]]                     # chart id (not live, day, week, month, year, refresh, defaults)
        showEmpty = true              # optional; default false, keep this chart visible with no plotted data
        # showEmptyStartDate = 2024-03-01  # optional; showEmpty only for periods ending after this day
        [[[year]]]                  # optional chart-level view section (after the chart's options)
            show = false            # hide the whole chart in the year view
        [[[outTemp]]]               # series id (unique inside the chart)
            # payload_key = outTemp_F     # Live only: MQTT payload key (dotted path); default: detected (§8.1)
            # convertFunction = "function(value) { return value; }"  # Live only, with payload_key; returns the display unit
            # data_binding = wx_binding   # default: WeeWX default binding
            # obs_type = outTemp           # WeeWX observation type; defaults to series id
            # data_type = outTemp          # legacy alias for obs_type
            # plotType = line             # line | bar | scatter
            # aggregateType = avg         # explicit aggregation (required for non-native bars)
            # aggregateInterval = PT15M   # explicit resolution for all views
            # statistics = min, max, avg  # default: see 6.2
            # show = false                # hide the series in all views (default true; views override)
            # showEmpty = true            # period views: keep this series visible without values
            # showEmptyStartDate = 2024-03-01  # optional; default: inherited from the chart
            showMaxMarkPoint = true
            showMinMarkPoint = true
            showAvgMarkLine = true
            lineColor = '#b44242'
            decimals = 1
            [[[[live]]]]                  # optional per-view override of
                show = false              # show / plotType / aggregateType / aggregateInterval
            [[[[day]]]]
                aggregateInterval = PT5M
            [[[[week]]]]
                plotType = bar            # e.g. bars in the week chart only
                aggregateType = max       # required for non-native bars
            [[[[year]]]]
                show = false              # hide this series in the year chart only
```

The bundled Bootstrap `skin.conf` sets `generate_history = false` by default, and the generator also
defaults to `false` when the option is omitted from a custom configuration. Set it explicitly to
`true` to enable full historical generation.

With `generate_history = false`, each report run generates today's calendar day, starting at station
local midnight, and rolling week/month/year windows. Each rolling window is a fixed-length span ending
at the generation time: 8 days for week, 32 days for month, and 367 days for year. The report writes
the current-day and rolling files and updates `current.json`; it omits calendar week/month/year files
and does not start the automatic worker that builds completed historical periods or its manifest.
The period picker and previous/next/current/today controls are hidden. Links to past days resolve to
today, while links to calendar weeks, months, and years resolve to the corresponding rolling view.

This setting does not delete existing historical files. `historyregen` can still be run explicitly,
but automatic historical backfill stays disabled. When enabling history generation, the backfill
worker may take a long time on a large archive and use hundreds of megabytes of disk space; configure
`backfill_pause` to limit its load.

Display options (`seriesName`, `plotType`, `lineColor`, `lineWidth`, `decimals`, `yAxisIndex`,
`yAxisMin`, `symbol`, `symbolSize`, `interval`, `minInterval`, `maxInterval`, `splitNumber`,
`labelFontSize`, `showTooltipValueNone`, `dataReferences`, `showMaxMarkPoint`, `showMinMarkPoint`,
`showAvgMarkLine`, `animation`, `fontSize`) apply to all views. Y axes after the first are aligned
to the ticks of the first axis, so ECharts ignores their `minInterval`; the skin then labels only
multiples of `minInterval`. With a minimum (`yAxisMin`, or 0 for bars and some groups) and
`minInterval`, the axis reaches at least minimum + `minInterval`; on an aligned axis its maximum is
fitted after rendering to the tick segments of the first axis (including a partial segment when its
maximum is expanded, e.g. for a marker), so the steps are 0.2, 0.25, 0.5 or an
integer multiple of `minInterval` (UV: `yAxisMin = 0`, `minInterval = 1` shows integer labels and
at least 0 and 1). `plotType` may also be set per view
(`[[[[day]]]] plotType = bar`); it overrides the series `plotType` in that view only and also
selects that view's default resolution (`line` or `bar`) and the `aggregateType` requirement of bars
(§6.1). The resolved type is exported per view as `plot_type`. The series-level `show` option
(`[[[outTemp]]] show = false`) defaults to `true` and hides the series in all views; the per-view
`show` option inherits it and overrides it for that view (`[[[[week]]]] show = true`). Set `show = false`
to omit a series from that period's chart. Hidden series are also
excluded from that view's generated data unless another visible series needs the same data.
Period charts are hidden when none of their visible series has a non-null data point in the selected
view. Set the chart-level `showEmpty = true` option to keep a chart visible even when it has no
plotted data; it defaults to `false`. This option belongs directly under the chart section
(`[[outTemp]]`), not under an individual series. The optional chart-level `showEmptyStartDate`
(`YYYY-MM-DD`, station time, e.g. the day a sensor was installed) limits `showEmpty` to periods
ending after the start of that day; earlier periods without data stay hidden. An invalid date is
logged and ignored.
In all views (including Live, where the rolling window counts and a series reappears with its first
value), a series is hidden when it has no non-null value in the loaded
period (SQL `NULL` only; `0` counts as a value). Scatter points hidden because a `dataReferences`
value is `0` or missing do not count as values. A y axis is removed when all its series are hidden,
and the following axes move down. Set `showEmpty = true` (and optionally `showEmptyStartDate`, same
semantics as above) on a series to keep it visible without data. A series without its own
`showEmpty` inherits `showEmpty` and `showEmptyStartDate` from its chart.
For aggregated views, the localized aggregation type is appended to the series label (for example,
`Outside temperature (Max)`); translations come from `[Texts]` in the selected language file.
`payload_key` and `convertFunction` are only used by the Live view (§8.1). A chart-level view section
(`[[outTemp]] [[[live]]] show = false`) hides the whole chart in that view; it must follow the
chart's own options (ConfigObj assigns later scalars to the subsection). Min/max mark points and the avg mark line use the
server-side statistics (§3.5), not values derived from chart points; a mark point whose time lies
outside the axis is drawn at the axis edge. They are drawn only for series
whose values are comparable with the raw record extremes: not for `sum` or `vecdir` aggregations
and not for direction series. Instead the legend shows the period total (`Σ`, statistic `sum`) of
`sum` series and the vector mean direction (`Ø`, statistic `vecdir`) of direction series.
`plotType = scatter` works as follows when `dataReferences` are given: they name series ids of the
same chart, the series is labelled `<reference label> / <label>`, each point is
`[end, value, reference values…]` (so `symbolSize` functions can use `data[2]`), points whose
referenced value at the same bucket end is `0`/`null` are hidden, and the axis tooltip shows
`<reference value> / <value>`. A scatter series without own references that another series
references, or any referenced series with `show = false`, is only a data source: it is not drawn,
has no legend entry and no y axis, but its data is still generated. A scatter series that is neither
referenced nor references anything is drawn on its own.

### 6.1 Resolution / aggregation priority

1. series per-view option (`[[[[week]]]] aggregateInterval` / `aggregateType`)
2. series option (`aggregateInterval` / `aggregateType`)
3. view default (`[[defaults]][[[<view>]]] line|bar`, chosen by the plot type of the view;
   `line_aggregate_type` for line/scatter)
4. documented fallback: `native` for the live and day views.

For `live`, a `P1D` inherited from the series option falls back to the live view default; an explicit
`[[[[live]]]] aggregateInterval = P1D` is a configuration error.

* `aggregateInterval` accepts a resolution code or one of the equivalent seconds values
  (300, 600, 900, 1800, 3600, 7200, 10800, 21600; 86400 → `P1D`).
* A **bar** series with a non-native resolution and no `aggregateType` is a configuration error:
  logged, series skipped. The aggregation is never guessed from the plot type.
* Line/scatter series without `aggregateType` use `line_aggregate_type` (a documented,
  configurable view default).
* `native` ignores `aggregateType`.
* A series named in another series' `dataReferences` is forced to the referencing series'
  resolution per view (its own `aggregateInterval` is ignored, its `aggregateType` kept), so the
  bucket ends match. Conflicting forced resolutions and unknown references are logged.

### 6.2 Default statistics

`aggregateType = sum` → `sum, max`; `aggregateType = vecdir` → `vecavg, vecdir`; otherwise
`min, max, avg`; observations `windDir`/`wind` always default to `vecavg, vecdir`. Overridable
with `statistics`. Non-native `windDir` series without `aggregateType` use `vecdir` (data type
`wind`) instead of `line_aggregate_type`.

## 7. Locks and processes

* Worker lock: `<state dir>/worker.lock` created with `O_CREAT|O_EXCL`, containing pid, host and
  start time; refreshed after every period. A lock is stale if the pid no longer exists (same
  host) or it was not refreshed for 30 minutes. Backfill and `historyregen` share this lock; the
  report generator never waits for it.
* The report generator writes only `current.json`, `current/*` and `rolling/*`; the worker writes
  only the manifest and completed period files. No file has two writers.
* `python -m user.historyregen --period {day|week|month|year|all}… [--from D] [--to D]
  [--series KEY…] [--config weewx.conf] [--report NAME] [--dry-run]` regenerates completed periods
  overlapping the range (`D` = `YYYY`, `YYYY-MM` or `YYYY-MM-DD`; default whole archive) under the
  worker lock (exit code 2 if busy). It removes week entries/files that are `incompatible` or not
  aligned with the current `week_start` within the range, resets `error` entries and retry counters
  of regenerated periods, and deletes `worker.json` and `generator.json` so that the worker re-checks
  the archive and the generator rewrites current/rolling files on the next report run. `--series`
  limits regeneration to periods whose published file lacks a matching series key of the current
  configuration (observation type, `binding/type` or full series key).

## 8. Additive keys in `weewxData.json`

Added by `jsonengine.py` (on any configuration error the keys are omitted):

* `period_charts` – `{"order": [chart ids], "charts": {id: {<chart options>, "series": {id: …}}}}`.
  Each series carries its display options, resolved `data_type` (`obs_type`, legacy `data_type`, else
  series id), `label` (`seriesName`, else
  `[Labels][[Generic]]`, else data type), `obs_group`, `target_unit` and
  `views.<view>` = `{key, observation, data_binding, data_type, aggregate_type, resolution,
  statistics, show, plot_type, obs_group, target_unit}` for `live`, `day`, `week`, `month`, `year`
  (`obs_group` of a `vecdir` view is `group_direction`). Each chart carries `views.<view>.show`.
* `period_config` – `data_url`, `generate`, `generate_history`, `week_start` (0 = Monday … 6 = Sunday),
  `refresh`, `archive_interval`, `show_daynight`, `view_resolutions`, `errors` (configuration
  errors of `[Charts]`).
* `period_titles` – `day`, `week`, `month`, `year` formats from `[Units][[TimeFormats]]`
  `period_title_*` (defaults `%x`, `%x`, `%B %Y`, `%Y`). `%x` is replaced server-side by the date
  pattern of the WeeWX process locale (e.g. `%d.%m.%Y`); the frontend formats the remaining tokens
  `%d %e %m %y %Y %b %B %a %A %%` with `month_names`, `month_abbr`, `day_names`, `day_abbr`
  (localized with the process locale, days Monday first). `formats` contains the same four formats
  unresolved. The process locale is shared by all reports, so the frontend replaces the names and
  resolves `formats` again with the report locale (`locale` of the language file, `jsLocale` in the
  page) via Intl/Luxon; the server values are the fallback if the page has no valid locale. The week
  title is `<first day>–<last day>`, each formatted with `week`.

### 8.1 Live view

`live` – the rolling Live window (`[JSONGenerator] timespan` hours) in **database units**:

```json
{"axis": {"start": 1700000000, "end": 1700086400}, "generated": 1700086410,
 "observations": {"wx_binding/outTemp": {"data_binding": "wx_binding", "data_type": "outTemp",
   "unit": "degree_F", "group": "group_temperature", "points": [[start, end, value], …],
   "extreme_types": ["min", "max"],
   "extremes": [{"start": dayStart, "end": dayEnd, "min": [value, ts], "max": [value, ts]}, …]}},
 "sun_events": [[ts, brightness, phase], …]}
```

* `points` are the native archive records of the window (`end` = `dateTime`, `start` = `end -
  interval`). Every observation needed by a series visible in `live` or by a gauge is listed once
  (`wind` and `windDir` series and a `windDir` gauge add `windSpeed` and `windDir` of the same binding).
* `extremes` hold the daily minimum/maximum (from the daily summaries) of each station-local calendar
  day overlapping the window, only for series with `showMinMarkPoint`/`showMaxMarkPoint`.
* `sun_events` (format as in the period files, §3) extend 6 h beyond `axis.end`, so the day/night background stays correct while MQTT
  extends the window.

Gauges (`[LiveGauges]`, including the wind radar observations) use the same observations: each
`gauges.<id>` carries `observation` (key in `live.observations`, from the gauge's `data_binding`,
default the skin's binding, and `data_type`, default the gauge id), `target_unit` and `obs_group`.
The former per-gauge keys `weewxData.<gauge id>` (display unit series) no longer exist; without
`[Charts]` there is no `live` and the gauges stay empty (logged). Explicit `payload_key` /
`convertFunction` that differ between the Live series and the gauges of one observation are logged
as a warning (server and browser console); the first Live series wins, else the first gauge.

Frontend (`js/livecore.js`, `js/livestore.js`, `js/livecharts.js`, `js/gauges.js`): `LiveStore` holds
the shared state (loaded on every page); the Live charts render through `PeriodChartCore.buildOption`
with view `live`, so all display options behave as in the period views. MQTT payload keys are
detected automatically per observation: `<data_type>_<unit label>` as published by weewx-mqtt
(`F`, `C`, `in`, `mph`, `kph`, `mps`, `Wpm2`, otherwise the unit name, e.g. `barometer_mbar`) in a unit
convertible to the database unit (the database unit preferred), else `<data_type>` in the
`[StdConvert] target_unit` system. An explicit `payload_key` (dotted path; with `convertFunction`
from the display unit, otherwise from the `[StdConvert] target_unit` system) replaces the detection.
Values are converted to the database unit and form the provisional record of the running archive
interval
(avg; max for `windGust`; speed-weighted vector mean for `windDir`; sum for `rain` and other sum
types). Gauges show the newest MQTT value (else the last record, `stuckNeedleEnabled`) and a heat map
of the window's records, aggregated by `aggregateInterval` (s, UTC grid) / `aggregateType` if set; the
wind radar uses the archive records. Aggregated series are bucketed in the browser on the station-local wall-clock grid of their
resolution; buckets ending after the server data (running or containing MQTT values) and native records
built from MQTT values are provisional. Statistics (legend, avg mark
line) are computed over the window; min/max mark points show one pair per calendar day inside the
window (markers left of the axis are dropped, not clamped) and today's pair follows MQTT values. The
window rolls with the newest value or the current time; a chart with bars ends at the end of the
running bar interval instead (same window length), so the provisional bar is shown completely. Charts
are redrawn at most once per second. Charts and gauges off screen are not redrawn; they are brought up
to date when scrolled into view (charts hidden for lack of data are re-checked on every server load).
Chart and gauge canvases use at most device pixel ratio 2. A canvas whose context the browser dropped
and restored (`contextrestored`) is repainted at once; a gauge that fails to build is skipped without
affecting the other gauges. A highlight of a line series whose view a re-render removed (axis pointer
of a touch) is ignored instead of throwing inside ECharts.
The tooltip header shows the record end time for native series and the interval for aggregated
series. The zoom toolbox appears while the pointer is over a chart.

Diagnostics (`js/debuglog.js`): `?debug=1` in the page URL enables a debug mode for this browser
(kept in localStorage until `?debug=0`). It logs main-thread stalls of the visible page (`STALL`),
gaps without painted frames while visible (`NOFRAME`; without `STALL` the browser did not present
frames although scripts kept running), long
(animation) frames with script attribution where supported, render / gauge / reload timings, MQTT
message counts, pause/resume, canvas context loss / restore, gauge rebuilds and build errors, heap
size, DOM size and errors with their top stack frames into a ring buffer in localStorage, so
the log survives a frozen or killed tab. A "Debug" button shows the log with Copy / Share / Clear.

UI texts (tab labels, `Current`, `Today`, `rolling`, state messages) are `[Texts]` keys of the
language files rendered into `index.html`; languages without them fall back to the English key.

Frontend routing (`js/periodcore.js`, `js/periods.js`): URL hash `#day` (current day),
`#day/yyyyMMdd`, `#week`
(rolling), `#week/yyyyMMdd`, `#month[/yyyyMM]`, `#year[/yyyy]`; Live = no hash. `#day` keeps no date
in the URL and moves on to the next day at midnight (or as soon as today's data is available);
`#day/<today>` and invalid or future day IDs are rewritten to `#day`. A date-style week
URL is normalized to the configured week start, an 8-digit month URL to `yyyyMM`, and 6- or 8-digit
year URLs to `yyyy`. Short `#month/yyyy` and `#week/yyyy` URLs select the earliest available period
in that year; `#week/yyyymm` selects the earliest available week overlapping that month. These
normalizations replace the hash without navigating away. Invalid or unavailable week/month/year IDs
remain on that period view and show its data status. Each tab remembers its selection while the page is open; in rolling mode
"previous" opens the running calendar period. Title token `%e` = day of month without padding.

Frontend data loading (`js/periodstore.js`, `js/periodsdata.js`): `current.json` and `manifest.json`
are fetched with `?t=<now>` (re-checked at most every 60 s, on tab activation, when the browser tab
becomes visible and on every poll); manifest segments and period files with `?r=<rev>`. Manifest
segments are loaded lazily: only the segment of the selected period (e.g. `#year/2016` →
`manifest/year/all.json` + `year/2016.json.gz`), the newest day segment for the default day, the
segments of a `#week|month/yyyy[mm]` prefix, the segments of the adjacent periods (background, for
prev/next across a year boundary) and the segments shown in the open picker page. Loaded segments are
kept for the page session and only reloaded when `manifest.json` lists a new rev; a failing segment
only affects its own periods (state `unknown`, retried after 30 s). Completed
files are kept in an in-memory LRU of 100 files (key = path + rev); current/rolling files are cached
separately and reloaded only on a new `rev`. Concurrent requests for the same URL are merged,
failures are never cached and retried with backoff 5 s · 2ⁿ (max. 10 min). Mutable views poll
shortly after `generated + refresh` (at least every 60 s); pending entries and a running backfill
poll with the view's `refresh` (day: `archive_interval`). A selected running period that has ended
keeps showing its last running version ("provisional") until the worker publishes the completed file.

Recommended HTTP caching (web server / CDN, not set by the skin): `css/*`, `js/*` (`?v=<mtime>`),
`historic_data/{day,week,month,year}/*` and `historic_data/manifest/*` (`?r=<rev>`, content
addressed) may be served with `Cache-Control: public, max-age=31536000, immutable`;
`ts.json`, `weewxData.json`, `reportData.json`, `historic_data/current.json`,
`historic_data/manifest.json` and `historic_data/{current,rolling}/*` with `Cache-Control: no-cache`.
Example for Apache (`.htaccess` in `HTML_ROOT`, needs `mod_headers`):

```apache
<IfModule mod_headers.c>
    # versioned (?v=<mtime>) or content-addressed (?r=<rev>) files
    <FilesMatch "(\.(js|css|woff2?|json\.gz)|^(\d{4}|all)\.json)$">
        Header set Cache-Control "public, max-age=31536000, immutable"
    </FilesMatch>
    <FilesMatch "^(ts|weewxData|reportData|current|manifest)\.json$">
        Header set Cache-Control "no-cache"
    </FilesMatch>
</IfModule>
```

`current/*.json.gz` and `rolling/*.json.gz` are fetched with `?r=<rev>` as well, so `immutable` is
safe for them; only the index files above must be revalidated.

Frontend charts (`js/periodchartcore.js`, `js/periodcharts.js`): one ECharts instance per chart of
`period_charts.order`. The x axis is exactly `axis` (edge buckets are clipped). Lines and scatter
points are placed at the bucket end; lines are interrupted where consecutive points do not touch
(archive gaps, `null` values). Bars are drawn from `start` to `end` of each bucket, so DST days and
calendar days keep their real width; provisional buckets are drawn lighter. The axis tooltip shows,
for the hovered time `t`, every series' bucket with `start < t ≤ end`, its interval bounds and
"provisional" for provisional values. Day/night backgrounds are drawn from `sun_events` (live/day/week
only). Values are converted with `units.js`; a missing conversion function keeps the database
unit and logs a console note. Legend selections are kept when the same view is refreshed.
Time axis labels drill down one level: year labels open the calendar month (`#month/<YYYYMM>`),
month labels the week containing that station-local day (per `week_start`), week labels the day
(`#day/<YYYYMMDD>`); day labels are plain text. A label is a link (hand cursor, highlighted on
hover) only if the target is selectable per the manifest like in the period picker (`ok`/`gaps` or
the running period); manifest segments of all targets on the axis are preloaded after rendering.
Navigation changes the hash, so the browser's back button returns to the previous chart.
The view tabs (`js/periods.js`, `PeriodCore.tabTargetId`) are context-aware while a calendar period
is shown: a coarser tab opens the period containing its start (day 25.11. → its week, month 202611,
year 2026; a week belongs to the month/year of its first day), a finer tab opens the remembered
selection if it lies inside the shown period, else the running sub-period if the shown period is
running, else the first sub-period starting inside it (not before the first archive period). From
Live, a rolling window or an invalid route the tab opens its remembered selection as before. With
`generate_history = false` a tab always opens the rolling window (week/month/year) or the current day
(`#day`).

Period picker (`js/periodpicker.js`): day = month grid of days, week = month grid whose rows are the
weeks starting on `week_start` (a week is listed in the month of its first day), month = 12 months
of a year, year = pages of 12 years. Cell states come from the manifest (§5): `ok`/`gaps` and the
running period are selectable (`gaps` is hatched), `pending` (label "History is being built" while
the backfill runs), `nodata`, `error`, `incompatible` and future periods are disabled with a title.
Navigation is limited to the range from the first archive period to the running period. Selecting a
period navigates to `#<view>/<id>`; for week/month/year this leaves the rolling window. The panel
closes on selection, Escape, an outside click or a route change; selection and Escape return focus to
the picker button.

## 9. Versioning

`schema_version` is incremented on any incompatible change. Files with another version are
reported as `incompatible` and require `python -m user.historyregen`.
