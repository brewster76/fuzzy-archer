# Tests

## Python (backend)

Requires Python 3 with `pytest`, `configobj` and `jsonschema` (plus `tzdata` on Windows) and a WeeWX 5 source tree:

```
git clone --depth 1 --branch v5.5.2 https://github.com/weewx/weewx.git /tmp/weewx
WEEWX_SRC=/tmp/weewx/src python -m pytest tests/python -q
```

## JavaScript (frontend logic)

Requires Node.js 18 or later; no packages needed:

```
node --test tests/js
```

## Manual acceptance (UI)

The browser UI is accepted manually. After installing the skin and running at least one report cycle:

Live:
- [ ] Live gauges render and update via MQTT without `payload_key` (keys detected); the needle shows the newest MQTT value and the heat map matches the Live chart of the same observation.
- [ ] Live charts (rendered via `periodchartcore.js`): day/night background, tooltips, one min/max pair per day, MQTT values extend the window and update today's min/max.
- [ ] `weewxData.json` contains `live`, `period_charts`, `period_config`, `period_titles`; each gauge has `observation` (a key in `live.observations`), no `weewxData.<gauge>` series.
- [ ] A leftover `[LiveCharts]` section logs a warning and is ignored.
- [ ] Switching Live → Day/Week/Month/Year → Live restores the Live view without reload errors.
- [ ] No errors in the browser console.

Period views:
- [ ] Day/Week/Month/Year buttons and `#day`, `#week`, `#month`, `#year` deep links open the right view.
- [ ] Rolling view, Back/Forward navigation and the period picker work; unavailable periods are disabled.
- [ ] Charts show gaps for missing data, the status line shows backfill progress and load errors.
- [ ] Refresh intervals from `[Charts][[refresh]]` are honoured.

Other pages and languages:
- [ ] Statistics, history, news and about pages still render.
- [ ] A translated report (e.g. `lang = de`) shows translated labels and locale date formats.
