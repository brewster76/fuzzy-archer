# -*- coding: utf-8 -*-
#    See the file LICENSE.txt for your rights.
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
from weeutil.config import merge_config
from weeutil.weeutil import to_bool
from weeutil.weeutil import TimeSpan
from datetime import datetime, timedelta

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

class JSONGenerator(weewx.reportengine.ReportGenerator):
    """Class for managing the JSON generator."""

    def run(self):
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
        self.units_dict = self.skin_dict['Units']
        try:
            merge_config(self.units_dict, self.config_dict['StdReport']['Defaults']['Units'])
        except KeyError as keyError:
            log.debug("JSONGenerator: Could not merge ['StdReport']['Defaults']['Units'] because '%s' is missing" % keyError.args[0])
        
        self.labels_dict = self.skin_dict['Labels']
        try:
            merge_config(self.labels_dict, self.config_dict['StdReport']['Defaults']['Labels'])
        except KeyError as keyError:
            log.debug("JSONGenerator: Could not merge ['StdReport']['Defaults']['Labels'] because '%s' is missing" % keyError.args[0])
        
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
        if config is not None:
            self.add_period_data(config)
            ngen += self.add_live_data(config)
        gauge_data_items = live_gauge_data_items(self.gauge_dict)
        for gauge in self.gauge_dict.sections:
            if gauge == 'wind_radar':
                continue
            if gauge not in gauge_data_items:
                continue
            gauge_config = self.frontend_data['gauges'][gauge]
            ret, gauge_history = self.gen_history_data(gauge, gauge_config, self.gauge_dict[gauge].get('data_binding'))
            gauge_config['target_unit'] = self.get_target_unit(gauge)
            gauge_config['obs_group'] = self.get_obs_group(gauge)

            if ret is not None:
                ngen += 1
                log.debug("Adding %s to frontend_data." % gauge)
                self.frontend_data[gauge] = gauge_history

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

    def add_live_data(self, config):
        """'live' (docs/historic-data-contract.md, section 8.1): native archive records of the rolling
        window (database units) plus daily extremes; aggregation happens in the browser.
        Returns the number of observations added."""
        try:
            from user.historyaggregate import SunEventProvider, station_location
            from user.historyperiods import StationZone
            start, end = self.first_timestamp, self.lastGoodStamp
            zone = StationZone.detect()
            observations = {}
            for obs_key, spec in config.live_observations().items():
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

    def gen_history_data(self, obs_name, item_config, binding_name):
        """Gauge history: [[end_ms, value in display units], ...]."""
        column_name = item_config.get('data_type', obs_name)
        log.debug("Generating history for obs_name %s and column_name %s with binding %s" % (obs_name, column_name, binding_name))

        if obs_name in self.frontend_data:
            log.debug("Data for observation %s has already been collected." % obs_name)
            return None, None
        try:
            if binding_name:
                db_manager = self.db_binder.get_manager(binding_name)
            else:
                db_manager = self.db_binder.get_manager()
        except Exception:
            if binding_name:
                log.exception("Could not get db_manager for binding %s", binding_name)
            else:
                log.exception("Could not get db_manager for default binding")
            return 0, None

        target_unit = self.get_target_unit(column_name)
        timespan = TimeSpan(self.first_timestamp, self.lastGoodStamp)
        try:
            series = weewx.xtypes.get_series(column_name, timespan, db_manager)
        except (weewx.UnknownType, weewx.UnknownAggregation) as e:
            log.warning("JSONGenerator: '%s' is not in the database, sending no data for it (%s: %s)"
                        % (column_name, type(e).__name__, e))
            return 1, []
        log.debug("Returning data series for '%s'" % column_name)
        return 1, self.combine_series(series, item_config, target_unit)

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


    def combine_series(self, series, item_config, target_unit):
        decimals = int(item_config.get('decimals', '3'))
        combined_series = []
        for index, interval_end_time in enumerate(series[1][0]):
            value = series[2][0][index]
            if value is not None:
                value = self.convert_value(value, decimals, series[2].unit, series[2].group, target_unit)
            combined_series.append([interval_end_time * 1000, value])
        return combined_series

    def convert_value(self, value, decimals, source_unit, source_group, target_unit):
        if target_unit != "":
            value_tuple = {0: value, 1: source_unit, 2: source_group}
            value = weewx.units.convert(value_tuple, target_unit)[0]

        return round(float(value), decimals + 1)

    def get_station_timezone(self):
        station_timezone = None
        if get_localzone_name is not None:
            # return IANA timezone, or fallback, using tzlocal
            # get_localzone_name can raise an exception if TZ environment variable is set to something it does not understand
            try:
                station_timezone = get_localzone_name()
            except zoneinfo.ZoneInfoNotFoundError as err:
                log.debug("tzlocal get_localzone_name execption. Will fallback to UTC offset: %s", err)
        else:
            log.warning("tzlocal not installed. Will fallback to UTC offset for station timezone")
        
        if station_timezone is None:
            station_timezone = utc_offset_string(datetime.now().astimezone().utcoffset().total_seconds())
        
        return station_timezone


LIVE_SUN_EVENT_MARGIN = 6 * 3600


def live_observation(db_binder, spec, zone, start, end):
    """One entry of weewxData.live.observations: native points [[start, end, value], ...] in database
    units and, if requested, the min/max of every local calendar day touching (start, end]."""
    from user.historyaggregate import native_series, standard_unit, _statistic_value
    data_type = spec['data_type']
    try:
        manager = db_binder.get_manager(spec['data_binding'])
    except Exception:
        log.exception("JSONGenerator: could not get db_manager for binding %s", spec['data_binding'])
        return None
    try:
        points, unit, group = native_series(manager, data_type, start, end)
    except (weewx.UnknownType, weewx.UnknownAggregation) as e:
        log.warning("JSONGenerator: '%s' is not in the database, sending no Live data for it (%s: %s)"
                    % (data_type, type(e).__name__, e))
        points = []
        unit, group = standard_unit(manager, data_type)
    extremes = []
    if spec.get('extremes') and points:
        day = zone.local(start).date()
        while True:
            day_start = zone.day_start(day)
            if day_start >= end:
                break
            day_end = zone.day_start(day + timedelta(days=1))
            entry = {'start': day_start, 'end': day_end}
            span = TimeSpan(day_start, day_end)
            for name in ('min', 'max'):
                entry[name] = None
                if name in spec['extremes']:
                    try:
                        entry[name] = _statistic_value(manager, data_type, name, span, span)[1]
                    except (weewx.UnknownType, weewx.UnknownAggregation):
                        pass
            extremes.append(entry)
            day += timedelta(days=1)
    return {'data_binding': spec['data_binding'], 'data_type': data_type, 'unit': unit, 'group': group,
            'points': points, 'extreme_types': list(spec.get('extremes') or []), 'extremes': extremes}


def utc_offset_string(offset_seconds):
    """'+HH:mm' / '-HH:mm', accepted by Luxon on the frontend as alternative to an IANA timezone."""
    offset_seconds = int(offset_seconds)
    sign = '-' if offset_seconds < 0 else '+'
    hours, minutes = divmod(abs(offset_seconds) // 60, 60)
    return f'{sign}{hours:02d}:{minutes:02d}'
