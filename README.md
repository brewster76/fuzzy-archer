Theme for WeeWX weather station software.
============
Interactive Gauge and Chart graphics showing current conditions, historic data in rolling week/month/year timespans, as well as optionally historic data for every day/week/month/year of the stations' history.

|                                                English example                                                |  German example with combined line/bar chart and scatter chart|
|:-------------------------------------------------------------------------------------------------------------:|:-------------------------:|
|   ![image](https://github.com/brewster76/fuzzy-archer/assets/58649043/d3d948ff-763e-42cd-a653-e40f3e6fdacb)   |  ![image](https://github.com/brewster76/fuzzy-archer/assets/58649043/aefe0b81-742a-453a-9e1f-3859330cc414)|
| ![mobile_en](https://github.com/brewster76/fuzzy-archer/assets/58649043/2b445b5c-250b-47ff-b80d-53e9c73b52d8) | ![mobile_de](https://github.com/brewster76/fuzzy-archer/assets/58649043/60abda1b-27b0-43ad-bff2-56881455f8b9)|


See it in action with live data (10s. refresh interval):

[Example page english](https://www.kainzbauer.net/weather/Rif/en)

[Example page Deutsch](https://www.kainzbauer.net/weather/Rif)

Interactive charts showing conditions over a timespan


MQTT enabled Gauges and charts - live weather data! 
(Live data needs extra extensions and configurations for publishing and subscribing MQTT messages and topics) see: [MQTT configuration](docs/configuration/mqtt.md)

An optional wind-direction radar shows the mean wind speed and maximum gust per compass direction over the Live
timespan, see [Gauges: Wind radar](docs/configuration/gauges.md#wind-radar).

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

Feature overview with screenshots: see [docs/feature-overview.md](docs/feature-overview.md).

Configuration: see the [configuration documentation](docs/configuration/README.md).

There are a couple of breaking changes with this version. It is recommended to start over with a new install and then customize your configs step by step.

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
  on `PYTHONPATH`, as the WeeWX user, e.g. `sudo -u weewx`; see `python -m user.historyregen --help`).
- Removed: `day.html`, `week.html`, `month.html`, `year.html`, the `ImageGenerator` / `LargeImageGenerator`
  configuration and the bundled fonts. Old generated pages and PNG files in the report directory can be deleted.
- Day/night chart backgrounds no longer require skyfield: without it (or if skyfield fails) the sun position is
  approximated in pure Python (event times within about 20 s). skyfield is still used when installed.
- Reports use their `locale` (from the language file or the report section) for dates and numbers, also when
  `lang` is no valid system locale. Before, e.g. an English report on a German system showed `Montag` and
  decimal commas. The `locale` must be installed (`locale -a`). The language files no longer inherit the German
  stats time formats (`… um …`) when `lang = de` is set in `[[Defaults]]`.
- Requires WeeWX 5.5 or newer.
- jQuery is no longer bundled (it was only used for one resize handler). Bootstrap 5.3.9, Bootstrap Icons 1.13.2 and
  MQTT.js 5.17.0 are bundled; the licenses of all bundled libraries are installed and published in `license/`.
- Font sizes of gauges, charts and the wind radar follow the browser font size (configured px are scaled like rem),
  see [Font sizes](docs/configuration/gauges.md#font-sizes).
- File formats and behaviour are specified in [docs/historic-data-contract.md](docs/historic-data-contract.md).

![Example_Rif](https://kainzbauer.net/example_rif.png)

License
-------
Copyright (C) Nick Dajda, Michael Kainzbauer and other contributors.

This program is free software; you can redistribute it and/or modify it under the terms of the GNU General Public
License as published by the Free Software Foundation; either version 2 of the License, or (at your option) any later
version (SPDX: `GPL-2.0-or-later`). See [LICENSE](LICENSE) for the text of the GNU General Public License version 2.

The skin bundles third-party libraries under their own licenses; see [skins/Bootstrap/license](skins/Bootstrap/license):
Bootstrap and Bootstrap Icons (MIT), Apache ECharts (Apache-2.0, includes ZRender, BSD-3-Clause), Luxon (MIT),
MQTT.js (MIT, with the notices of its bundled dependencies).
