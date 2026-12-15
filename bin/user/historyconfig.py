# -*- coding: utf-8 -*-
#    SPDX-License-Identifier: GPL-2.0-or-later
#    Distributed under the terms of the GNU General Public License, version 2 or (at your
#    option) any later version. See the file LICENSE for your rights.
"""Resolution of the [Charts] skin configuration into per-view series and observation plans.

One configuration serves the Live view (rolling window, data in weewxData.json, updated via MQTT) and
the period views Day / Week / Month / Year (period files).

Works on plain dicts (configobj sections are dicts). See docs/historic-data-contract.md, section 6.
"""

import datetime
import logging
import math

from user.historyperiods import PERIODS, NATIVE, CALENDAR_DAY, normalize_resolution

log = logging.getLogger(__name__)

LIVE = 'live'
VIEWS = (LIVE,) + PERIODS   # reserved names: view sections, never chart or series ids
LEGACY_SECTIONS = ('LiveCharts',)
PLOT_TYPES = ('line', 'bar', 'scatter')
SUPPORTED_AGGREGATES = ('avg', 'sum', 'min', 'max', 'count', 'first', 'last', 'vecdir', 'vecavg')
SUPPORTED_STATISTICS = ('min', 'max', 'avg', 'sum', 'vecavg', 'vecdir')
WIND_COMPONENTS = ('windDir', 'windSpeed')
VECTOR_AGGREGATES = ('vecdir', 'vecavg')

DEFAULT_REFRESH = {'day': 0, 'week': 3600, 'month': 10800, 'year': 21600}
DEFAULT_VIEW_RESOLUTIONS = {
    'live': {'line': NATIVE, 'bar': 'PT30M'},
    'day': {'line': NATIVE, 'bar': NATIVE},
    'week': {'line': 'PT15M', 'bar': 'PT1H'},
    'month': {'line': 'PT2H', 'bar': 'P1D'},
    'year': {'line': 'P1D', 'bar': 'P1D'},
}


class ConfigError(ValueError):
    pass


_legacy_warned = set()


def warn_legacy_sections(skin_dict, report_name=None):
    """[LiveCharts] was replaced by [Charts]; it is ignored (logged once)."""
    for name in LEGACY_SECTIONS:
        key = (report_name, name)
        if name in (skin_dict or {}) and key not in _legacy_warned:
            _legacy_warned.add(key)
            log.warning("Report %s: section [%s] is no longer supported and is ignored. Move its charts to "
                        "[Charts] (see the fuzzy-archer README, 'Charts')", report_name or '?', name)


def as_list(value):
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return [str(v).strip() for v in value if str(v).strip()]
    return [v.strip() for v in str(value).split(',') if v.strip()]


def as_bool(value, default=False):
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text in ('true', 'yes', 'on', '1'):
        return True
    if text in ('false', 'no', 'off', '0', ''):
        return False
    raise ConfigError("Not a boolean: '%s'" % value)


def _number(value, default, cast):
    if value is None or str(value).strip() == '':
        return default
    return cast(value)


def default_statistics(aggregate_type, data_type):
    """Contract 6.2. Wind direction always uses vector statistics."""
    if aggregate_type == 'sum':
        return ['sum', 'max']
    if aggregate_type in VECTOR_AGGREGATES or data_type in ('windDir', 'wind'):
        return ['vecavg', 'vecdir']
    return ['min', 'max', 'avg']


def observation_key(binding, data_type):
    return '%s/%s' % (binding, data_type)


def series_key(binding, data_type, aggregate_type, resolution):
    return '%s/%s/%s/%s' % (binding, data_type, aggregate_type if resolution != NATIVE else 'none', resolution)


class ViewSeries(object):
    """A series as computed for one view (day/week/month/year)."""

    def __init__(self, binding, data_type, aggregate_type, resolution, statistics, show=True, plot_type='line'):
        self.binding = binding
        self.plot_type = plot_type
        self.data_type = data_type
        self.aggregate_type = aggregate_type if resolution != NATIVE else None
        self.resolution = resolution
        self.statistics = statistics
        self.show = show
        self.needed = False     # hidden, but referenced by a visible series (dataReferences)
        self.key = series_key(binding, data_type, self.aggregate_type, resolution)
        self.obs_key = observation_key(binding, data_type)

    def to_dict(self):
        return {'key': self.key, 'observation': self.obs_key, 'data_binding': self.binding,
                'data_type': self.data_type, 'aggregate_type': self.aggregate_type or 'none',
                'resolution': self.resolution, 'statistics': list(self.statistics), 'show': self.show,
                'plot_type': self.plot_type}


class SeriesConfig(object):
    def __init__(self, chart_id, series_id, options, views, resolve=None):
        self.chart_id = chart_id
        self.series_id = series_id
        self.options = options      # scalar display options
        self.views = views          # view -> ViewSeries
        self.resolve = resolve      # (view, resolution) -> ViewSeries with a forced resolution


class ChartConfig(object):
    def __init__(self, chart_id, options, series, views=None):
        self.chart_id = chart_id
        self.options = options
        self.series = series
        self.views = views or {}    # view -> scalar chart option overrides (e.g. show = false)

    def shown_in(self, view):
        return as_bool(self.views.get(view, {}).get('show'), True)


class ChartsConfig(object):
    """Resolved [Charts] configuration."""

    def __init__(self, section, default_binding='wx_binding'):
        section = section or {}
        self.default_binding = default_binding
        self.errors = []
        self._resolve_options(section)
        self._resolve_defaults(section)
        self.charts = self._resolve_charts(section)

    def _resolve_options(self, section):
        self.chart_items = as_list(section.get('chart_items'))
        self.generate = as_bool(section.get('generate'), True)
        self.generate_history = as_bool(section.get('generate_history'), False)
        self.data_url = str(section.get('data_url') or 'historic_data').strip().strip('/') or 'historic_data'
        self.show_daynight = as_bool(section.get('show_daynight'), True)
        self.transition_angle = _number(section.get('transition_angle'), 8, int)
        self.state_root = (section.get('state_root') or '').strip() or None
        self.max_retries = _number(section.get('max_retries'), 3, int)
        self.retry_backoff = _number(section.get('retry_backoff'), 600, int)
        self.backfill_pause = _number(section.get('backfill_pause'), 0.02, float)
        self.gap_threshold = self._gap_threshold(section)

    @staticmethod
    def _gap_threshold(section):
        try:
            gap_threshold = _number(section.get('gap_threshold'), 1.0, float)
        except ValueError as e:
            raise ConfigError("gap_threshold must be a percentage between 0 and 100") from e
        if not math.isfinite(gap_threshold) or not 0 <= gap_threshold <= 100:
            raise ConfigError("gap_threshold must be a percentage between 0 and 100")
        return gap_threshold

    def _resolve_defaults(self, section):
        refresh = section.get('refresh') or {}
        self.refresh = {view: _number(refresh.get(view), DEFAULT_REFRESH[view], int) for view in PERIODS}

        defaults = section.get('defaults') or {}
        self.line_aggregate_type = str(defaults.get('line_aggregate_type') or 'avg').strip()
        self.view_resolutions = {}
        for view in VIEWS:
            view_defaults = defaults.get(view) or {}
            self.view_resolutions[view] = {
                kind: normalize_resolution(view_defaults.get(kind, DEFAULT_VIEW_RESOLUTIONS[view][kind]))
                for kind in ('line', 'bar')
            }
            if view == LIVE and CALENDAR_DAY in self.view_resolutions[view].values():
                raise ConfigError("[Charts] [[defaults]] [[[live]]]: resolution %s is not supported in the "
                                  "Live view" % CALENDAR_DAY)

    def _resolve_charts(self, section):
        charts = []
        for chart_id in self.chart_items:
            chart_section = section.get(chart_id)
            if chart_id in VIEWS or chart_id in ('refresh', 'defaults'):
                self._error("[Charts] '%s' is a reserved name and cannot be used as chart id" % chart_id)
                continue
            if not isinstance(chart_section, dict):
                self._error("[Charts] chart '%s' listed in chart_items has no section" % chart_id)
                continue
            chart = self._resolve_chart(chart_id, chart_section)
            if chart.series:
                charts.append(chart)
        return charts

    def _error(self, message):
        log.error(message)
        self.errors.append(message)

    def _normalize_show_empty_start_date(self, options, location):
        start_date = options.get('showEmptyStartDate')
        if start_date is not None:
            try:
                options['showEmptyStartDate'] = datetime.date.fromisoformat(str(start_date).strip()).isoformat()
            except ValueError:
                self._error("[Charts] %s: showEmptyStartDate '%s' is not a date (YYYY-MM-DD), "
                            "ignored" % (location, start_date))
                del options['showEmptyStartDate']

    def _resolve_chart(self, chart_id, chart_section):
        options = {k: v for k, v in chart_section.items() if not isinstance(v, dict)}
        self._normalize_show_empty_start_date(options, "[[%s]]" % chart_id)
        views = {}
        series = []
        for series_id, series_section in chart_section.items():
            if not isinstance(series_section, dict):
                continue
            if series_id in VIEWS:
                views[series_id] = {k: v for k, v in series_section.items() if not isinstance(v, dict)}
                try:
                    as_bool(views[series_id].get('show'), True)
                except ConfigError as e:
                    self._error("[Charts] [[%s]] [[[%s]]]: %s, ignored" % (chart_id, series_id, e))
                    views[series_id].pop('show')
                continue
            try:
                series.append(self._resolve_series(chart_id, series_id, series_section))
            except ValueError as e:
                self._error("[Charts] [[%s]] [[[%s]]]: %s. Series skipped." % (chart_id, series_id, e))
        self._apply_references(chart_id, series)
        return ChartConfig(chart_id, options, series, views)

    def _apply_references(self, chart_id, series):
        """dataReferences: referenced series use the grid of the referencing series (values are matched
        by bucket end) and are generated even where they are hidden."""
        by_id = {s.series_id: s for s in series}
        forced = {}     # (series id, view) -> series id that forced the resolution
        for s in series:
            for ref_id in as_list(s.options.get('dataReferences')):
                ref = by_id.get(ref_id)
                if ref is None or ref is s:
                    log.warning("[Charts] [[%s]] [[[%s]]]: dataReferences '%s' is not a series of "
                                "this chart, ignored", chart_id, s.series_id, ref_id)
                    continue
                for view in VIEWS:
                    vs = s.views[view]
                    rv = ref.views[view]
                    if rv.resolution != vs.resolution:
                        owner = forced.get((ref_id, view))
                        if owner is not None:
                            log.warning("[Charts] [[%s]]: series '%s' is referenced with different "
                                        "resolutions in view '%s'; keeping the one of '%s'",
                                        chart_id, ref_id, view, owner)
                            continue
                        try:
                            new_rv = ref.resolve(view, vs.resolution)
                        except ValueError as e:
                            self._error("[Charts] [[%s]] [[[%s]]]: cannot use resolution %s of "
                                        "referencing series '%s' in view '%s': %s"
                                        % (chart_id, ref_id, vs.resolution, s.series_id, view, e))
                            continue
                        log.info("[Charts] [[%s]] [[[%s]]]: view '%s' uses resolution %s of "
                                 "referencing series '%s'", chart_id, ref_id, view, vs.resolution, s.series_id)
                        new_rv.needed = rv.needed
                        ref.views[view] = rv = new_rv
                    forced.setdefault((ref_id, view), s.series_id)
                    if vs.show and not rv.show:
                        rv.needed = True

    def _resolve_series(self, chart_id, series_id, section):
        options = {k: v for k, v in section.items() if not isinstance(v, dict)}
        self._normalize_show_empty_start_date(options, "[[%s]] [[[%s]]]" % (chart_id, series_id))
        binding = str(section.get('data_binding') or self.default_binding).strip()
        data_type = str(section.get('obs_type') or section.get('data_type') or series_id).strip()
        plot_type = self._plot_type(section.get('plotType'), 'line')
        if '/' in binding or '/' in data_type:
            raise ConfigError("data_binding and data_type must not contain '/'")
        explicit_statistics = self._resolve_explicit_statistics(section)
        views = self._resolve_series_views(data_type, binding, plot_type, section, explicit_statistics)


        def resolve(view, resolution):
            view_section = section.get(view)
            return self._resolve_view(view, data_type, binding, plot_type, section,
                                      view_section if isinstance(view_section, dict) else {},
                                      explicit_statistics, resolution)
        return SeriesConfig(chart_id, series_id, options, views, resolve)

    @staticmethod
    def _plot_type(value, default):
        plot_type = str(value).strip() if value is not None else default
        if plot_type not in PLOT_TYPES:
            raise ConfigError("unknown plotType '%s'" % plot_type)
        return plot_type

    @staticmethod
    def _resolve_explicit_statistics(section):
        if 'statistics' not in section:
            return None
        statistics = as_list(section.get('statistics'))
        unknown = [stat for stat in statistics if stat not in SUPPORTED_STATISTICS]
        if unknown:
            raise ConfigError("unsupported statistics %s" % unknown)
        return statistics

    def _resolve_series_views(self, data_type, binding, plot_type, section, explicit_statistics):
        views = {}
        for view in VIEWS:
            view_section = section.get(view)
            if not isinstance(view_section, dict):
                view_section = {}
            views[view] = self._resolve_view(view, data_type, binding, plot_type, section,
                                             view_section, explicit_statistics)
        return views

    def _resolve_view(self, view, data_type, binding, plot_type, section, view_section, explicit_statistics,
                      forced_resolution=None):
        # 6.1 priority: per-view > series > view default (> native fallback for day, part of defaults)
        plot_type = self._plot_type(view_section.get('plotType'), plot_type)
        resolution = view_section.get('aggregateInterval', section.get('aggregateInterval'))
        if forced_resolution is not None:
            resolution = forced_resolution
        elif resolution is None:
            kind = 'bar' if plot_type == 'bar' else 'line'
            resolution = self.view_resolutions[view][kind]
        else:
            resolution = normalize_resolution(resolution)
        if view == LIVE and resolution == CALENDAR_DAY:
            if 'aggregateInterval' in view_section:
                raise ConfigError("resolution %s is not supported in the Live view" % CALENDAR_DAY)
            # inherited from the series: the Live view keeps its default grid
            resolution = self.view_resolutions[view]['bar' if plot_type == 'bar' else 'line']
        aggregate_type = view_section.get('aggregateType', section.get('aggregateType'))
        aggregate_type = str(aggregate_type).strip() if aggregate_type is not None else None
        effective_type, aggregate_type = self._resolve_aggregate(view, data_type, plot_type,
                                                                 resolution, aggregate_type)
        statistics = explicit_statistics if explicit_statistics is not None \
            else default_statistics(aggregate_type, effective_type)
        show = as_bool(view_section.get('show', section.get('show')), True)
        return ViewSeries(binding, effective_type, aggregate_type, resolution, statistics, show, plot_type)

    def _resolve_aggregate(self, view, data_type, plot_type, resolution, aggregate_type):
        if resolution == NATIVE:
            return data_type, None
        if aggregate_type is None:
            if plot_type == 'bar':
                raise ConfigError("bar series with resolution %s in view '%s' needs aggregateType"
                                  % (resolution, view))
            aggregate_type = 'vecdir' if data_type == 'windDir' else self.line_aggregate_type
        if aggregate_type not in SUPPORTED_AGGREGATES:
            raise ConfigError("unsupported aggregateType '%s'" % aggregate_type)
        if aggregate_type not in VECTOR_AGGREGATES:
            return data_type, aggregate_type
        if data_type not in WIND_COMPONENTS + ('wind',):
            raise ConfigError("%s is only supported for wind" % aggregate_type)
        return 'wind', aggregate_type

    # -----------------------------------------------------------------------------------------

    def view_plan(self, view):
        """(series, observations) for one view.

        series: ordered dict series_key -> ViewSeries (deduplicated)
        observations: dict obs_key -> {'data_binding', 'data_type', 'statistics': [..]} (union of stats)
        """
        series = {}
        observations = {}
        for chart in self.charts:
            if not chart.shown_in(view):
                continue
            for s in chart.series:
                vs = s.views[view]
                if not (vs.show or vs.needed):
                    continue
                series.setdefault(vs.key, vs)
                obs = observations.setdefault(vs.obs_key, {'data_binding': vs.binding,
                                                           'data_type': vs.data_type,
                                                           'statistics': []})
                for stat in vs.statistics:
                    if stat not in obs['statistics']:
                        obs['statistics'].append(stat)
        return series, observations

    def live_observations(self):
        """Observations whose native records the Live view needs: obs_key -> {'data_binding', 'data_type',
        'extremes': [min/max]}. Wind direction always brings wind speed (vector statistics / aggregation).
        Daily extremes are only queried for series showing min/max mark points."""
        series, _ = self.view_plan(LIVE)
        result = {}

        def add(binding, data_type):
            return result.setdefault(observation_key(binding, data_type),
                                     {'data_binding': binding, 'data_type': data_type, 'extremes': []})

        for chart in self.charts:
            if not chart.shown_in(LIVE):
                continue
            for s in chart.series:
                vs = s.views[LIVE]
                if vs.key not in series:
                    continue
                if vs.data_type in ('wind',) + WIND_COMPONENTS:
                    add(vs.binding, 'windDir')
                    add(vs.binding, 'windSpeed')
                    if vs.data_type == 'wind':
                        continue
                entry = add(vs.binding, vs.data_type)
                for name, option in (('min', 'showMinMarkPoint'), ('max', 'showMaxMarkPoint')):
                    if as_bool(s.options.get(option), False) and name not in entry['extremes']:
                        entry['extremes'].append(name)
        return result

    def to_frontend(self):
        """Chart definitions for weewxData.json 'period_charts' (labels / units are added by the caller)."""
        result = {}
        for chart in self.charts:
            chart_dict = dict(chart.options)
            chart_dict['views'] = {view: dict(chart.views.get(view, {}), show=chart.shown_in(view))
                                   for view in VIEWS}
            chart_dict['series'] = {}
            for s in chart.series:
                series_dict = dict(s.options)
                series_dict['views'] = {view: vs.to_dict() for view, vs in s.views.items()}
                chart_dict['series'][s.series_id] = series_dict
            result[chart.chart_id] = chart_dict
        return {'order': [c.chart_id for c in self.charts], 'charts': result}

    def signature(self):
        """Stable description of everything that influences generated files (for regeneration detection)."""
        views = {}
        for view in PERIODS:
            series, observations = self.view_plan(view)
            views[view] = {'series': sorted(series), 'observations':
                {k: sorted(v['statistics']) for k, v in sorted(observations.items())}}
        return {'views': views, 'show_daynight': self.show_daynight,
                'transition_angle': self.transition_angle, 'gap_threshold': self.gap_threshold}


# ---------------------------------------------------------------------------------------------
# weewxData.json additions (contract 8), used by user.jsonengine
# ---------------------------------------------------------------------------------------------

DEFAULT_TITLE_FORMATS = {'day': '%x', 'week': '%x', 'month': '%B %Y', 'year': '%Y'}
# Tokens the frontend formatter understands; everything else is passed through literally.
TITLE_TOKENS = ('%d', '%e', '%m', '%y', '%Y', '%b', '%B', '%a', '%A', '%%')
_REFERENCE_DATE = (2033, 11, 22)   # all fields distinguishable: 2033 / 33 / 11 / 22


def locale_date_pattern(strftime=None):
    """Pattern of the locale's %x using only %d/%m/%y/%Y, derived from a reference date
    (nl_langinfo is not available on every platform)."""
    import datetime
    fmt_date = strftime or (lambda fmt: datetime.date(*_REFERENCE_DATE).strftime(fmt))
    text = fmt_date('%x')
    names = [(fmt_date('%' + t), t) for t in ('B', 'A', 'b', 'a')]
    for value, token in sorted(names, key=lambda n: -len(n[0])) + [('2033', 'Y'), ('33', 'y'), ('11', 'm'),
                                                                   ('22', 'd')]:
        if value:
            text = text.replace(value, '\0' + token)
    return text.replace('%', '%%').replace('\0', '%')


def resolve_title_format(fmt, date_pattern):
    """Replace %x (and %D) by the locale date pattern; other tokens stay for the frontend."""
    result = []
    i = 0
    while i < len(fmt):
        if fmt[i] == '%' and i + 1 < len(fmt):
            token = fmt[i:i + 2]
            result.append(date_pattern if token in ('%x', '%D') else token)
            i += 2
        else:
            result.append(fmt[i])
            i += 1
    return ''.join(result)


def period_titles(time_formats, strftime=None):
    """'period_titles' for weewxData.json: formats per view plus localized month/day names.

    `time_formats` is the [Units][[TimeFormats]] section; strftime(fmt, date) defaults to the active locale.
    """
    import datetime
    if strftime is None:
        def strftime(fmt, date):
            return date.strftime(fmt)
    time_formats = time_formats or {}
    pattern = locale_date_pattern(lambda fmt: strftime(fmt, datetime.date(*_REFERENCE_DATE)))
    titles = {}
    formats = {}
    for view in PERIODS:
        fmt = time_formats.get('period_title_' + view) or DEFAULT_TITLE_FORMATS[view]
        if isinstance(fmt, (list, tuple)):
            fmt = ', '.join(fmt)  # configobj splits unquoted values containing commas
        formats[view] = str(fmt)
        titles[view] = resolve_title_format(str(fmt), pattern)
    # unresolved formats: the frontend resolves %x with the report locale (jsLocale) when available
    titles['formats'] = formats
    months = [datetime.date(2001, m, 1) for m in range(1, 13)]
    days = [datetime.date(2001, 1, 1) + datetime.timedelta(days=d) for d in range(7)]
    titles['month_names'] = [strftime('%B', d) for d in months]
    titles['month_abbr'] = [strftime('%b', d) for d in months]
    titles['day_names'] = [strftime('%A', d) for d in days]   # Monday first (WeeWX week_start encoding)
    titles['day_abbr'] = [strftime('%a', d) for d in days]
    return titles


def frontend_charts(config, obs_group_of, target_unit_of, generic_labels=None):
    """'period_charts' for weewxData.json: to_frontend() plus label, obs_group and target_unit per
    series and view (vecdir is always group_direction)."""
    generic_labels = generic_labels or {}
    result = config.to_frontend()
    for chart in config.charts:
        chart_dict = result['charts'][chart.chart_id]
        for s in chart.series:
            series_dict = chart_dict['series'][s.series_id]
            data_type = str(s.options.get('obs_type') or s.options.get('data_type') or s.series_id)
            series_dict['data_type'] = data_type
            series_dict['label'] = str(s.options.get('seriesName') or generic_labels.get(data_type) or data_type)
            series_dict['obs_group'] = obs_group_of(data_type)
            series_dict['target_unit'] = target_unit_of(series_dict['obs_group'])
            for view, vs in s.views.items():
                group = 'group_direction' if vs.aggregate_type == 'vecdir' else series_dict['obs_group']
                series_dict['views'][view]['obs_group'] = group
                series_dict['views'][view]['target_unit'] = target_unit_of(group)
    return result


def frontend_config(config, week_start, archive_interval):
    """'period_config' for weewxData.json."""
    return {'data_url': config.data_url, 'generate': config.generate,
            'generate_history': config.generate_history, 'week_start': int(week_start),
            'refresh': dict(config.refresh.items()),
            'archive_interval': int(archive_interval),
            'gap_threshold': config.gap_threshold,
            'show_daynight': config.show_daynight, 'view_resolutions': config.view_resolutions,
            'errors': list(config.errors)}
