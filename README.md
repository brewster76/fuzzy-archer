Theme for WeeWX weather station software.
============
Gauge and Chart graphics showing current conditions.

|                                                English example                                                |  German example with combined line/bar chart and scatter chart|
|:-------------------------------------------------------------------------------------------------------------:|:-------------------------:|
|   ![image](https://github.com/brewster76/fuzzy-archer/assets/58649043/d3d948ff-763e-42cd-a653-e40f3e6fdacb)   |  ![image](https://github.com/brewster76/fuzzy-archer/assets/58649043/aefe0b81-742a-453a-9e1f-3859330cc414)|
| ![mobile_en](https://github.com/brewster76/fuzzy-archer/assets/58649043/2b445b5c-250b-47ff-b80d-53e9c73b52d8) | ![mobile_de](https://github.com/brewster76/fuzzy-archer/assets/58649043/60abda1b-27b0-43ad-bff2-56881455f8b9)|


See it in action with live data (10s. refresh interval):

[Example page english](https://www.kainzbauer.net/weather/Rif/en)

[Example page Deutsch](https://www.kainzbauer.net/weather/Rif)

Interactive charts showing conditions over a timespan


MQTT enabled Gauges and charts - live weather data! 
(Live data needs extra extensions and configurations for publishing and subscribing MQTT messages and topics) see: https://github.com/brewster76/fuzzy-archer/wiki/MQTT-setup

An optional wind-direction radar can be enabled with `enabled = true` in `[LiveGauges][[wind_radar]]`. It shows
the mean wind speed and maximum gust for N, NO, O, SO, S, SW, W and NW over the configured Live timespan.
The default is `false`; when enabled, the required wind observations are generated even if their gauges are
not listed in `live_gauge_items`. MQTT sources should provide the `windDir`, `windSpeed` and `windGust` values
(detected automatically, see below); the radar uses the archive records of the Live window. Direction labels use
the selected locale's `[Units][[Ordinates]] directions`; series names use `[Labels][[Generic]] windSpeed` and
`windGust`. Hovering a direction label shows only that direction's speed and gust; clicking a label pins the
tooltip until another direction label or an empty area of the radar is clicked.
The two radar series colors can be customized in `[LiveGauges][[wind_radar]]` with `wind_speed_color` and
`wind_gust_color` (CSS color values); they default to `#428bca` and `#b44242`.

Statistics: daily/weekly/monthly/yearly/alltime, highs/lows, ...

Historic data in color coded html tables.

Available in multiple languages. Help wanted! We need native speakers to check on:

- catalan
- spanish
- finnish
- french
- greek
- korean
- dutch
- thai

Read the upgrading guides in the wiki, if you already have an older version installed: https://github.com/brewster76/fuzzy-archer/wiki

New in the next version (unreleased):
- Day / Week / Month / Year are now interactive ECharts views inside the Live page (`index.html#day`, `#week/20261116`,
  `#month/202611`, `#year/2026`) instead of PNG images.
  - Week, month and year open as rolling windows (last 8 / 32 / 367 days); the arrows and the calendar
    picker switch to calendar periods. The running day/period is refreshed in the background.
  - **Breaking change:** all charts, including Live!, are configured in one new section `[Charts]` (list `chart_items`).
    The former section `[LiveCharts]` is ignored (a warning is logged); move custom chart
    settings from weewx.conf into `[Charts]`. Per-view differences go into `[[[[live]]]]` / `[[[[day]]]]` … below a
    series, a chart is hidden in a view with `[[[live]]] show = false` below the chart.
  - Live! uses the same chart renderer as the period views: rolling window with MQTT updates, aggregation in the
    browser, one min/max marker pair per calendar day. `js/charts.js` was removed.
  - Gauges and Live! share one data basis (`weewxData.live`): an observation used by a gauge and a Live chart is
    queried and kept only once. The gauges therefore need `[Charts]`; the former `weewxData.<gauge>` series are gone.
    The gauge needle always shows the newest MQTT value; the wind radar uses the archive records of the window.
  - MQTT payload keys are detected automatically (weewx-mqtt names such as `outTemp_F`, `windSpeed_kph`,
    `outHumidity`); the `payload_key` entries were removed from `[LiveGauges]` and `[Charts]`. Set `payload_key`
    only for other names (e.g. a weewx-mqtt `name` override or another publisher). Differing explicit
    `payload_key`s of a gauge and a Live series of the same observation are logged as a warning.
  - The bundled Bootstrap skin defaults to `[Charts] generate_history = false`: it generates today's day and rolling week/month/year views, without automatic historical backfill. See the [history data contract](docs/historic-data-contract.md#6-configuration-charts) for details and the custom-configuration fallback.
- Data files are written to `historic_data/` in the report directory: the running and rolling periods by the new
  `user.historydata.PeriodDataGenerator` on every report run, completed periods by a low-priority background
  worker that builds the whole history once and then keeps up with new periods.
- Regenerate completed periods after correcting archive data or changing `[Charts]`
  (including `gap_threshold`; completed periods are not automatically recalculated):
  `python -m user.historyregen --period all` (run with WeeWX's Python, the WeeWX `bin` directory
  on `PYTHONPATH`; see `python -m user.historyregen --help`).
- Removed: `day.html`, `week.html`, `month.html`, `year.html`, the `ImageGenerator` / `LargeImageGenerator`
  configuration and the bundled fonts. Old generated pages and PNG files in the report directory can be deleted.
- Day/night chart backgrounds no longer require skyfield: without it (or if skyfield fails) the sun position is
  approximated in pure Python (event times within about 20 s). skyfield is still used when installed.
- Requires WeeWX 5.5 or newer.
- File formats and behaviour are specified in [docs/historic-data-contract.md](docs/historic-data-contract.md).

New in v4.5:
- Upgraded dependencies
  - pyephem is deprecated and now skyfield is used for day/night background in Live Charts
  - configuration for ephemeris file
  - make sure you install skyfield, if you want day/night background in Live Charts
  - there is a [weewx-skyfield-almanac](https://github.com/roe-dl/weewx-skyfield-almanac) extension for WeeWX
    - If you chose to install weewx-skyfield-almanac, it may be a good idea to use the same ephemeris file download location
- More predefined config examples for [HistoryReport]
- Additional norwegian translations (thx to @[Aslak Vaa](https://github.com/aslak47))
- Additional czech translations (thx to @[Jiri Dobry](https://github.com/dobryj))
- Additional italian translations (thx to @[Claudio Baldari](https://github.com/bald982))

- Fixed issues
    - https://github.com/brewster76/fuzzy-archer/issues/200 (thx to @[WernerKr](https://github.com/WernerKr))

Change list: https://github.com/brewster76/fuzzy-archer/compare/v4.4...v4.5

New in v4.4:

- Upgraded dependencies
- New Features
  - Support for all-time summaries for months and years on history page (https://github.com/brewster76/fuzzy-archer/issues/69)
  - Images section for StationInfo Panel (https://github.com/brewster76/fuzzy-archer/discussions/173) (thx to @[dcapslock](https://github.com/dcapslock))
  - Nav dropdown submenus (https://github.com/brewster76/fuzzy-archer/pull/174) (thx to @[dcapslock](https://github.com/dcapslock))
  - Optional ordinate directions for windDir gauge (https://github.com/brewster76/fuzzy-archer/commit/fc995fe95b1949a9a6c41d24cd2016a08daa98db) (thx to @[dcapslock](https://github.com/dcapslock)) 
- Fixed issues
  - https://github.com/brewster76/fuzzy-archer/issues/167 (thx to @[dcapslock](https://github.com/dcapslock))
  - https://github.com/brewster76/fuzzy-archer/issues/169 (thx to @[dcapslock](https://github.com/dcapslock))
  - https://github.com/brewster76/fuzzy-archer/issues/163 (thx to @[dcapslock](https://github.com/dcapslock))
  - https://github.com/brewster76/fuzzy-archer/issues/187 (thx to @[claudobahn](https://github.com/claudobahn))
  - https://github.com/brewster76/fuzzy-archer/issues/188 (thx to @[claudobahn](https://github.com/claudobahn))
  - https://github.com/brewster76/fuzzy-archer/issues/191 (thx to @[claudobahn](https://github.com/claudobahn))

Many thanks to all contributors for your open eyes, discussion inputs, PRs, filing issues! Namely @[Aslak Vaa](https://github.com/aslak47) for this version.

Change list: https://github.com/brewster76/fuzzy-archer/compare/v4.3...v4.4

New in v4.3:

- Upgraded dependencies
- WeeWX 5.1 and above supports configuration of an individual locale for each report
- Fixed issues
  - https://github.com/brewster76/fuzzy-archer/issues/137
  - https://github.com/brewster76/fuzzy-archer/issues/140
  - https://github.com/brewster76/fuzzy-archer/issues/141
  - https://github.com/brewster76/fuzzy-archer/issues/143
  - https://github.com/brewster76/fuzzy-archer/issues/146
  - https://github.com/brewster76/fuzzy-archer/issues/144
  - https://github.com/brewster76/fuzzy-archer/issues/152
  - https://github.com/brewster76/fuzzy-archer/issues/153
  - https://github.com/brewster76/fuzzy-archer/issues/154
- New norwegian translation (thx to @[Aslak Vaa](https://github.com/aslak47))
- Added feature to configure gauge needle behaviour with null or missing data (thx to @[claudobahn](https://github.com/claudobahn))
- New default symbol for shipped lightning chart.
- symbolSize is configurable, even with a JS function (see shipped lightning chart configs)
- Other smaller fixes

Change list: https://github.com/brewster76/fuzzy-archer/compare/v4.2...v4.3

New in v4.2:

- Upgraded dependencies
- Overhaul of the UI, optimizations for mobile devices, more compact on mobile devices
- Navbar is fixed on top, faster and easier navigation especially on mobile devices
- Introduced Bootstrap Icons (https://icons.getbootstrap.com/)
- History: redundant specification of maxvalues for colors was removed, remove them from your custom configs (leaving them will still work, but is of no use)
- Support for customizing report data JSON in front end
- Fixed async refresh for sum aggregation in live charts
- Config option for axis intervals
- Config option for station info items
- Moon phase, sunrise/set, rain summaries, uptime is now updated asyncronously every archive_interval
- Added rain summaries in station info

New in v4.1:

- Mixed charts: you can now mix "line" series with "bar" series. A mixed radiation/UV chart is already in the configs, you can enable it by adding it to live_chart_items
- New chart type "scatter". A scatter chart for lightning strikes and distance is already in the configs, you can enable it by adding it to live_chart_items
- Configurable custom pages
- Configurable news items
- More config options for charts
- Gauges, charts, stats and history items are now shown and ordered explicitly using a configuration list.
- Mulit-language linking support: you can switch languages vie dropdown in multi-language installations
- localization throughout charts and gauges (the stats and history page still depends on the systems locale, see https://github.com/weewx/weewx/issues/867)
- Bugfixes and enhancements

New in v4.0:

- Complete and thorough overhaul of the skin, many breaking changes. It is recommended to start over with a fresh install
- This skin used to consist of three skins, now reduced to one
- Localization is now done the WeeWX way
- Less and easier configuration
- Many customizations can now be done by configuration only, no more need to touch the templates
- Day/night background in Live Charts (needs pyephem installed)
- Bug fixes and other enhancements

![Example_Rif](https://kainzbauer.net/example_rif.png)

See it in action (legacy v2.x): [dajda.net](http://dajda.net/)

Gauge with 3 Needles / Markers examples:

![Example 1](https://github.com/danimaciasperea/fuzzy-archer/blob/master/curImpTempGauge.png)

![Example 2](https://github.com/danimaciasperea/fuzzy-archer/blob/master/inTempGauge.png)

Frequently asked questions: [here](https://github.com/brewster76/fuzzy-archer/issues?q=label%3AFAQ+)
