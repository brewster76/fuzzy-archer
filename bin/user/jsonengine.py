# -*- coding: utf-8 -*-
#    SPDX-License-Identifier: GPL-2.0-or-later
#    Distributed under the terms of the GNU General Public License, version 2 or (at your
#    option) any later version. See the file LICENSE for your rights.
#    Author: Michael Kainzbauer (github: mkainzbauer)
"""generator for configuration and initializing live data skin

Tested with sqlite, may not work with other databases.

Directions for use:

1) Put this file in the weewx/bin/user directory.
2) Add user.jsonengine.JSONGenerator to the list of Generators in skin.conf.
3) Add a [JSONGenerator] section to skin.conf.
   Any data contained in this section are created when the report generator
   runs.
4) Object member names must match the Weewx field name, e.g. outTemp or barometer
5) Here is an example [JSONGenerator] section:

############################################################################################
#
# Settings for JSON Generator
#
TODO: example
"""
import logging
import json
import os.path
import zoneinfo

import weewx.reportengine
import weewx.xtypes

try:
    from weeutil.weeutil import accumulateLeaves
except ImportError:
    from weeutil.config import accumulateLeaves
from weeutil.weeutil import to_bool
from weeutil.weeutil import TimeSpan
from datetime import datetime, timedelta
from user.reportlocale import apply_report_locale

try:
    from tzlocal import get_localzone_name
except ImportError:
    get_localzone_name = None

log = logging.getLogger(__name__)

def live_gauge_data_items(gauge_dict):
    """Return configured gauges plus observations required by the optional wind radar."""
    items = gauge_dict.get('live_gauge_items', [])
    if isinstance(items, str):
        items = [item.strip() for item in items.split(',') if item.strip()]
    items = list(items or [])
    wind_radar = gauge_dict.get('wind_radar', {})
    if to_bool(wind_radar.get('enabled', False)):
        for observation in ('windDir', 'windSpeed', 'windGust'):
            if observation not in items:
                items.append(observation)
    return items


def gauge_observations(gauge_dict, default_binding):
    """Gauges that need data: gauge id -> {'data_binding', 'data_type', 'observation'} for the configured
    gauges plus the wind radar observations, each with its own [LiveGauges] section. 'observation' is the
    key of the shared Live observation (weewxData.live.observations)."""
    from user.historyconfig import observation_key
    result = {}
    for gauge in live_gauge_data_items(gauge_dict):
        section = gauge_dict.get(gauge)
        if gauge == 'wind_radar' or not isinstance(section, dict):
            continue
        binding = str(section.get('data_binding') or default_binding).strip()
        data_type = str(section.get('data_type') or gauge).strip()
        result[gauge] = {'data_binding': binding, 'data_type': data_type,
                         'observation': observation_key(binding, data_type)}
    return result


def live_observation_specs(config, gauges):
    """Observations of weewxData.live: those of the Live charts plus those of the gauges, each queried once.
    A wind direction gauge brings the wind speed (speed-weighted mean of the running interval)."""
    from user.historyconfig import observation_key
    observations = config.live_observations()

    def add(binding, data_type):
        observations.setdefault(observation_key(binding, data_type),
                                {'data_binding': binding, 'data_type': data_type, 'extremes': []})

    for spec in gauges.values():
        add(spec['data_binding'], spec['data_type'])
        if spec['data_type'] == 'windDir':
            add(spec['data_binding'], 'windSpeed')
    return observations


def _add_payload_source(sources, obs_key, origin, options):
    payload_key = str(options.get('payload_key') or '').strip()
    if payload_key:
        source = (payload_key, str(options.get('convertFunction') or '').strip())
        sources.setdefault(obs_key, []).append((origin, source))


def _format_payload_source(origin, source):
    payload_key = source[0]
    converter = ", convertFunction" if source[1] else ""
    return "%s: payload_key = %s%s" % (origin, payload_key, converter)


def _payload_conflict_message(obs_key, entries):
    used = entries[0]
    sources = ", ".join(_format_payload_source(origin, source)
                         for origin, source in entries)
    return ("observation %s has different MQTT sources (payload_key / convertFunction): %s; "
            "using the one of %s" % (obs_key, sources, used[0]))


def payload_conflicts(config, gauge_dict, gauges):
    """Messages for observations configured with different explicit MQTT sources (payload_key /
    convertFunction) in the Live series of [Charts] and in [LiveGauges]. The browser uses the first Live
    series, else the first gauge."""
    from user.historyconfig import LIVE
    sources = {}

    for chart in config.charts:
        if chart.shown_in(LIVE):
            for series in chart.series:
                origin = "[Charts] [[%s]] [[[%s]]]" % (chart.chart_id, series.series_id)
                _add_payload_source(sources, series.views[LIVE].obs_key, origin, series.options)

    for gauge, spec in gauges.items():
        origin = "[LiveGauges] [[%s]]" % gauge
        _add_payload_source(sources, spec['observation'], origin,
                            gauge_dict.get(gauge) or {})

    messages = []
    for obs_key, entries in sources.items():
        distinct_sources = {source for _, source in entries}
        if len(distinct_sources) > 1:
            messages.append(_payload_conflict_message(obs_key, entries))
    return messages


class JSONGenerator(weewx.reportengine.ReportGenerator):
    """Class for managing the JSON generator."""

    def run(self):
        apply_report_locale(self.skin_dict)
        enabled = False
        try:
            enabled = self.skin_dict['JSONGenerator']['enabled'].lower() == 'true'
        except KeyError:
            log.info("JSONGenerator failed to read config or config missing")
        else:
            if enabled:
                if self.setup():
                    self.gen_data()
            else:
                log.info("JSONGenerator is not enabled")
    def setup(self):
        self.json_dict = self.skin_dict['JSONGenerator']
        self.gauge_dict = self.skin_dict['LiveGauges']
        # the skin dictionary is already merged by the report engine (skin.conf, [[Defaults]], report section)
        self.units_dict = self.skin_dict['Units']
        self.labels_dict = self.skin_dict['Labels']

        self.frontend_data = {}

        # Create a converter to get this into the desired units
        self.converter = weewx.units.Converter(self.units_dict['Groups'])

        # Lookup the last reading in the archive
        db_manager = self.db_binder.get_manager()
        self.lastGoodStamp = db_manager.lastGoodStamp()
        if self.lastGoodStamp is None:
            log.info("JSONGenerator: the database contains no archive records yet, nothing to generate")
            return False

        self.record_dict_vtd = None
        batch_records = db_manager.genBatchRecords(self.lastGoodStamp - 1, self.lastGoodStamp)

        try:
            for rec in batch_records:
                if self.record_dict_vtd is None:
                    self.record_dict_vtd = rec

        except Exception:
            log.info("JSONGenerator: Cannot find the current reading")

        # For checking development code deals with 'None' readings correctly
        if self.gauge_dict.get('test_none_readings', None) is not None:
            for key in self.record_dict_vtd:
                self.record_dict_vtd[key] = None
        return True

    def gen_data(self):
        start_time = datetime.now().timestamp()
        ngen = 0
        unit_systems = {'US': weewx.units.USUnits, 'METRIC': weewx.units.MetricUnits, 'METRICWX': weewx.units.MetricWXUnits}
        source_unit_system = self.config_dict['StdConvert']['target_unit']

        self.frontend_data['lastGoodStamp'] = self.lastGoodStamp
        self.frontend_data['config'] = self.json_dict
        self.frontend_data['config']['archive_interval'] = self.config_dict['StdArchive']['archive_interval']
        self.frontend_data['config']['station_timezone'] = self.get_station_timezone()

        self.frontend_data['gauges'] = self.gauge_dict
        self.frontend_data['source_unit_system'] = {'type': source_unit_system}
        for unit_system_item in unit_systems[source_unit_system].items():
            self.frontend_data['source_unit_system'][unit_system_item[0]] = unit_system_item[1]
        self.frontend_data['units'] = self.units_dict
        self.frontend_data['labels'] = self.labels_dict
        live_options = accumulateLeaves(self.json_dict)
        duration = int(live_options.get('timespan'))
        self.first_timestamp = self.lastGoodStamp - duration * 60 * 60
        config = self.charts_config()
        default_binding = config.default_binding if config is not None \
            else self.skin_dict.get('data_binding', 'wx_binding')
        gauges = gauge_observations(self.gauge_dict, default_binding)
        for gauge, spec in gauges.items():
            # the gauge data is the Live observation `observation` (weewxData.live)
            gauge_config = self.frontend_data['gauges'][gauge]
            gauge_config['observation'] = spec['observation']
            gauge_config['target_unit'] = self.get_target_unit(spec['data_type'])
            gauge_config['obs_group'] = self.get_obs_group(spec['data_type'])
        if config is not None:
            self.add_period_data(config)
            for message in payload_conflicts(config, self.gauge_dict, gauges):
                log.warning("JSONGenerator: %s", message)
            ngen += self.add_live_data(config, gauges)
        elif gauges:
            log.warning("JSONGenerator: the gauges get their data from the Live data, which needs the section "
                        "[Charts]; the gauges stay empty")

        # Write JSON self.frontend_data output if a filename is specified
        data_filename = 'weewxData.json'
        timestamp_filename = 'ts.json'
        html_root = os.path.join(self.config_dict['WEEWX_ROOT'], live_options['HTML_ROOT'])

        if not os.path.exists(html_root):
            os.makedirs(html_root)
        self.write_json(os.path.join(html_root, data_filename))
        self.write_ts_file(os.path.join(html_root, timestamp_filename))

        finish_time = datetime.now().timestamp()

        log.info("JSONGenerator: Generated %d data items for %s in %.2f seconds" %
                 (ngen, self.skin_dict['REPORT_NAME'], finish_time - start_time))

    def charts_config(self):
        """Resolved [Charts] section (shared by the Live and the period views), None if absent or broken."""
        from user.historyconfig import ChartsConfig, warn_legacy_sections
        warn_legacy_sections(self.skin_dict, self.skin_dict.get('REPORT_NAME'))
        section = self.skin_dict.get('Charts')
        if not section:
            return None
        try:
            return ChartsConfig(section, self.skin_dict.get('data_binding', 'wx_binding'))
        except Exception:
            log.exception("JSONGenerator: could not read [Charts]")
            return None

    def add_period_data(self, config):
        """Chart definitions and view settings (docs/historic-data-contract.md, section 8).
        Errors are logged and the keys omitted; the gauges are not affected."""
        try:
            from user.historyconfig import frontend_charts, frontend_config, period_titles
            from user.historydata import resolve_week_start
            groups = self.units_dict.get('Groups', {})
            self.frontend_data['period_charts'] = frontend_charts(
                config, lambda data_type: weewx.units.obs_group_dict.get(data_type, ''),
                lambda group: groups.get(group, ''), self.labels_dict.get('Generic', {}))
            self.frontend_data['period_config'] = frontend_config(
                config, resolve_week_start(self.config_dict, self.stn_info),
                self.config_dict['StdArchive']['archive_interval'])
            self.frontend_data['period_titles'] = period_titles(self.units_dict.get('TimeFormats', {}))
        except Exception:
            log.exception("JSONGenerator: could not add chart configuration")
            for key in ('period_charts', 'period_config', 'period_titles'):
                self.frontend_data.pop(key, None)

    def add_live_data(self, config, gauges=None):
        """'live' (docs/historic-data-contract.md, section 8.1): native archive records of the rolling
        window (database units) plus daily extremes for the Live charts and the gauges; aggregation happens
        in the browser. Returns the number of observations added."""
        try:
            from user.historyaggregate import SunEventProvider, station_location
            from user.historyperiods import StationZone
            start, end = self.first_timestamp, self.lastGoodStamp
            zone = StationZone.detect()
            observations = {}
            for obs_key, spec in live_observation_specs(config, gauges or {}).items():
                observation = live_observation(self.db_binder, spec, zone, start, end)
                if observation is not None:
                    observations[obs_key] = observation
            sun_events = SunEventProvider(self.config_dict, self.skin_dict, config.show_daynight,
                                          config.transition_angle,
                                          station_location(self.config_dict, self.stn_info))
            self.frontend_data['live'] = {
                'axis': {'start': start, 'end': end}, 'generated': end, 'observations': observations,
                # beyond 'end': MQTT keeps extending the window until the next report run
                'sun_events': sun_events(start, end + LIVE_SUN_EVENT_MARGIN)}
            return len(observations)
        except Exception:
            log.exception("JSONGenerator: could not add Live chart data")
            self.frontend_data.pop('live', None)
            return 0

    def get_target_unit(self, column_name):
        try:
            return self.units_dict['Groups'][weewx.units.obs_group_dict[column_name]]
        except KeyError:
            log.info("JSONGenerator: self.units_dict['Groups'][weewx.units.obs_group_dict['%s']] is not present, using the empty string." % column_name)
            return ""

    def get_obs_group(self, column_name):
        try:
            return weewx.units.obs_group_dict[column_name]
        except KeyError:
            log.info("JSONGenerator: weewx.units.obs_group_dict['%s'] is not present, using the empty string." % column_name)
            return ""

    def write_json(self, data_filename):

        try:
            fp = open(data_filename, 'w')
        except IOError:
            log.error("JSONGenerator: Could not open %s for writing" % data_filename)
        else:
            with fp:
                json_string = json.dumps(self.frontend_data, indent=None)
                fp.write(json_string)

    def write_ts_file(self, timestamp_filename):
        try:
            fp = open(timestamp_filename, 'w')
        except IOError:
            log.error("JSONGenerator: Could not open %s for writing" % timestamp_filename)
        else:
            with fp:
                fp.write('{"lastGoodStamp":"' + str(self.lastGoodStamp) + '"}')

    def get_station_timezone(self):
        station_timezone = _detected_station_timezone()
        if station_timezone is not None:
            return station_timezone
        return utc_offset_string(datetime.now().astimezone().utcoffset().total_seconds())


def _detected_station_timezone():
    if get_localzone_name is None:
        log.warning("tzlocal not installed. Will fallback to UTC offset for station timezone")
        return None
    return _local_timezone_name()


def _local_timezone_name():
    try:
        return get_localzone_name()
    except zoneinfo.ZoneInfoNotFoundError as error:
        log.debug("tzlocal get_localzone_name exception. Will fallback to UTC offset: %s", error)
        return None


LIVE_SUN_EVENT_MARGIN = 6 * 3600


def _live_database_manager(db_binder, binding):
    try:
        return db_binder.get_manager(binding)
    except Exception:
        log.exception("JSONGenerator: could not get db_manager for binding %s", binding)
        return None


def live_observation(db_binder, spec, zone, start, end):
    """Build one live observation, including native points and optional daily extremes."""
    data_type = spec['data_type']
    manager = _live_database_manager(db_binder, spec['data_binding'])
    if manager is None:
        return None

    points, unit, group = _native_observation_series(manager, data_type, start, end)
    return _live_observation_payload(spec, data_type, unit, group, points,
                                     _live_extremes(manager, data_type, spec.get('extremes'),
                                                    zone, start, end))


def _live_observation_payload(spec, data_type, unit, group, points, extremes):
    return {'data_binding': spec['data_binding'], 'data_type': data_type, 'unit': unit, 'group': group,
            'points': points, 'extreme_types': list(spec.get('extremes') or []), 'extremes': extremes}


def _native_observation_series(manager, data_type, start, end):
    from user.historyaggregate import native_series, standard_unit
    try:
        return native_series(manager, data_type, start, end)
    except (weewx.UnknownType, weewx.UnknownAggregation) as error:
        log.debug("JSONGenerator: '%s' is not in the database, sending no Live data for it (%s: %s)",
                  data_type, type(error).__name__, error)
        unit, group = standard_unit(manager, data_type)
        return [], unit, group


def _live_extreme_value(manager, data_type, name, day_start, day_end):
    from user.historyaggregate import _statistic_value
    try:
        span = TimeSpan(day_start, day_end)
        return _statistic_value(manager, data_type, name, span, span)[1]
    except (weewx.UnknownType, weewx.UnknownAggregation):
        return None


def _live_day_extreme(manager, data_type, extreme_types, zone, day, end):
    day_start = zone.day_start(day)
    if day_start >= end:
        return None

    day_end = zone.day_start(day + timedelta(days=1))
    entry = {'start': day_start, 'end': day_end}
    for name in ('min', 'max'):
        entry[name] = None
        if name in extreme_types:
            entry[name] = _live_extreme_value(manager, data_type, name, day_start, day_end)
    return entry


def _live_extremes(manager, data_type, extreme_types, zone, start, end):
    if not extreme_types:
        return []
    day = zone.local(start).date()
    extremes = []
    while True:
        entry = _live_day_extreme(manager, data_type, extreme_types, zone, day, end)
        if entry is None:
            break
        extremes.append(entry)
        day += timedelta(days=1)
    return extremes


def utc_offset_string(offset_seconds):
    """'+HH:mm' / '-HH:mm', accepted by Luxon on the frontend as alternative to an IANA timezone."""
    offset_seconds = int(offset_seconds)
    sign = '-' if offset_seconds < 0 else '+'
    hours, minutes = divmod(abs(offset_seconds) // 60, 60)
    return f'{sign}{hours:02d}:{minutes:02d}'
