# -*- coding: utf-8 -*-
#    SPDX-License-Identifier: GPL-2.0-or-later
#    Distributed under the terms of the GNU General Public License, version 2 or (at your
#    option) any later version. See the file LICENSE for your rights.
"""Report generator for the period views: writes the running calendar periods (current/*) and the
rolling windows (rolling/*) plus current.json. Completed periods are written by the backfill worker.

Add user.historydata.PeriodDataGenerator to [Generators] generator_list and configure [Charts].
See docs/historic-data-contract.md, sections 2, 4 and 7.
"""

import hashlib
import json
import logging
import os
import time

from user import historyperiods as hp
from user import historywriter as hw
from user.historyconfig import ChartsConfig, warn_legacy_sections

log = logging.getLogger(__name__)

# Tolerance for due checks, so a refresh interval of 3600 s is not missed by a few seconds of report jitter.
DUE_TOLERANCE = 30
STATE_FILE = 'generator.json'


def config_hash(config, week_start, zone):
    signature = {'config': config.signature(), 'week_start': int(week_start), 'tz': zone.name,
                 'schema': hw.SCHEMA_VERSION}
    return hashlib.sha1(json.dumps(signature, sort_keys=True).encode('utf-8')).hexdigest()[:16]


def is_due(previous, period_id, refresh, now, force):
    """Due if forced (config change), missing, period rolled over or the refresh interval has elapsed."""
    if force or not previous:
        return True
    if period_id is not None and previous.get('period_id') != period_id:
        return True
    if refresh <= 0:
        return True
    return now - int(previous.get('generated', 0)) >= refresh - DUE_TOLERANCE


def _refresh_of(config, period, archive_interval):
    refresh = config.refresh[period]
    return refresh if refresh > 0 else int(archive_interval)


def _generation_reason(old, period_id, refresh, force):
    if force:
        return 'initial generation or configuration/week-start change'
    if not old:
        return 'no previously generated file'
    if period_id is not None and old.get('period_id') != period_id:
        return 'period rolled over from %s to %s' % (old.get('period_id'), period_id)
    if refresh <= 0:
        return 'refresh interval is zero'
    return 'refresh interval elapsed'


def _produce_mutable(root, kind, period, span, period_id, now, config, zone, week_start, db_managers,
                     default_binding, sun_events, archive_interval, build, written, tmp_dir=None):
    started = time.time()
    identifier = period_id or '%s..%s' % (span[0], span[1])
    log.info("PeriodDataGenerator: starting %s %s generation (%s)", kind, period, identifier)
    series, observations = config.view_plan(period)
    data = build(db_managers, default_binding, series, observations, zone,
                 'calendar' if kind == 'current' else 'rolling', period, period_id, span, now,
                 week_start=week_start, sun_events=sun_events, fallback_interval=archive_interval,
                 gap_threshold=config.gap_threshold)
    rel, rev = hw.write_current_file(root, kind, period, data, tmp_dir)
    written.append((kind, period))
    log.info("PeriodDataGenerator: finished %s %s generation (%s) in %.2f seconds; file=%s",
             kind, period, identifier, time.time() - started, rel)
    return {'file': rel, 'rev': rev, 'generated': now,
            'refresh': _refresh_of(config, period, archive_interval)}


def _generate_current_period(period, root, config, zone, week_start, now, db_managers,
                             default_binding, sun_events, archive_interval, build, force, old,
                             new_current, written, tmp_dir=None):
    if not config.generate_history and period != 'day':
        log.debug("PeriodDataGenerator: current %s data unchanged/not generated because "
                  "generate_history is false", period)
        return
    start_date = hp.current_period(zone, period, now, week_start)
    pid = hp.period_id(period, start_date)
    refresh = config.refresh[period]
    if not is_due(old, pid, refresh, now, force):
        elapsed = now - int(old.get('generated', 0))
        log.debug("PeriodDataGenerator: current %s %s unchanged; refresh interval not elapsed "
                  "(%d/%d seconds)", period, pid, elapsed, refresh)
        new_current[period] = dict(old, refresh=_refresh_of(config, period, archive_interval))
        return
    log.debug("PeriodDataGenerator: current %s %s will be regenerated because %s",
              period, pid, _generation_reason(old, pid, refresh, force))
    try:
        entry = _produce_mutable(root, 'current', period, hp.period_span(zone, period, start_date), pid,
                                 now, config, zone, week_start, db_managers, default_binding, sun_events,
                                 archive_interval, build, written, tmp_dir)
    except Exception:
        hw.log_failure(log, "PeriodDataGenerator: failed to generate current %s %s", period, pid)
        _retain_failed_current(period, pid, old, force, new_current)
        return
    entry['period_id'] = pid
    new_current[period] = entry
    previous_rev = old.get('rev') if old else None
    changed = previous_rev != entry['rev']
    log.info("PeriodDataGenerator: current %s %s data %s (revision %s -> %s)",
             period, pid, 'changed' if changed else 'unchanged', previous_rev or 'none', entry['rev'])


def _retain_failed_current(period, pid, old, force, new_current):
    if old and old.get('period_id') == pid and not force:
        new_current[period] = old
        log.debug("PeriodDataGenerator: current %s %s data unchanged; previous file retained "
                  "after generation failure", period, pid)
    elif old:
        log.debug("PeriodDataGenerator: previous current %s file remains unchanged on disk "
                  "but is not retained in the index after generation failure", period)


def _generate_rolling_period(period, root, config, zone, week_start, now, db_managers,
                             default_binding, sun_events, archive_interval, build, force, old,
                             new_rolling, written, tmp_dir=None):
    refresh = config.refresh[period]
    if not is_due(old, None, refresh, now, force):
        elapsed = now - int(old.get('generated', 0))
        log.debug("PeriodDataGenerator: rolling %s data unchanged; refresh interval not elapsed "
                  "(%d/%d seconds)", period, elapsed, refresh)
        new_rolling[period] = dict(old, refresh=_refresh_of(config, period, archive_interval))
        return
    log.debug("PeriodDataGenerator: rolling %s data will be regenerated because %s",
              period, _generation_reason(old, None, refresh, force))
    try:
        entry = _produce_mutable(root, 'rolling', period, hp.rolling_window(period, now), None, now,
                                 config, zone, week_start, db_managers, default_binding, sun_events,
                                 archive_interval, build, written, tmp_dir)
    except Exception:
        hw.log_failure(log, "PeriodDataGenerator: failed to generate rolling %s", period)
        _retain_failed_rolling(period, old, force, new_rolling)
        return
    new_rolling[period] = entry
    previous_rev = old.get('rev') if old else None
    changed = previous_rev != entry['rev']
    log.info("PeriodDataGenerator: rolling %s data %s (revision %s -> %s)",
             period, 'changed' if changed else 'unchanged', previous_rev or 'none', entry['rev'])


def _retain_failed_rolling(period, old, force, new_rolling):
    if old and not force:
        new_rolling[period] = old
        log.debug("PeriodDataGenerator: rolling %s data unchanged; previous file retained "
                  "after generation failure", period)
    elif old:
        log.debug("PeriodDataGenerator: previous rolling %s file remains unchanged on disk "
                  "but is not retained in the index after generation failure", period)


def generate_mutable(root, state_directory, config, zone, week_start, now, db_managers, default_binding,
                     sun_events=None, archive_interval=300, build=None):
    """Write all due current/rolling files and current.json. Returns the list of written (kind, period).

    A failed file is logged and not published; its previous entry is kept only if it still describes
    the same running period.
    """
    if build is None:
        from user.historyaggregate import build_period_data as build
    now = int(now)
    state_path = os.path.join(state_directory, STATE_FILE)
    try:
        state = hw.read_json(state_path) or {}
    except (OSError, ValueError):
        state = {}
    current_hash = config_hash(config, week_start, zone)
    force = state.get('config') != current_hash
    if force and state:
        log.info("PeriodDataGenerator: configuration changed, regenerating all current and rolling files")

    previous = hw.read_current_index(root) or {}
    if previous.get('week_start') != int(week_start):
        force = True
    old_current = previous.get('current', {})
    old_rolling = previous.get('rolling', {})
    new_current, new_rolling, written = {}, {}, []
    tmp_dir = hw.staging_dir(state_directory)

    for period in hp.PERIODS:
        _generate_current_period(period, root, config, zone, week_start, now, db_managers, default_binding,
                                 sun_events, archive_interval, build, force, old_current.get(period),
                                 new_current, written, tmp_dir)
    for period in hp.ROLLING_PERIODS:
        _generate_rolling_period(period, root, config, zone, week_start, now, db_managers, default_binding,
                                 sun_events, archive_interval, build, force, old_rolling.get(period),
                                 new_rolling, written, tmp_dir)

    hw.write_current_index(root, now, week_start, new_current, new_rolling, tmp_dir)
    if state.get('config') != current_hash:
        hw.write_json(state_path, {'config': current_hash})
    return written


def resolve_week_start(config_dict, stn_info=None):
    value = getattr(stn_info, 'week_start', None)
    if value is None:
        value = config_dict.get('Station', {}).get('week_start', 6)
    week_start = int(value)
    if not 0 <= week_start <= 6:
        raise ValueError("week_start must be 0..6, got %s" % value)
    return week_start


try:
    import weewx.reportengine

    class PeriodDataGenerator(weewx.reportengine.ReportGenerator):
        """Writes current and rolling period files of [Charts]."""

        def run(self):
            from user.reportlocale import apply_report_locale
            apply_report_locale(self.skin_dict)
            warn_legacy_sections(self.skin_dict, self.skin_dict.get('REPORT_NAME'))
            section = self.skin_dict.get('Charts')
            if not section:
                log.info("PeriodDataGenerator: no [Charts] section, nothing to do")
                return
            default_binding = self.skin_dict.get('data_binding', 'wx_binding')
            config = ChartsConfig(section, default_binding)
            if not config.generate:
                log.debug("PeriodDataGenerator: generate = false for report %s", self.skin_dict.get('REPORT_NAME'))
                return
            if not config.charts:
                log.warning("PeriodDataGenerator: [Charts] contains no valid chart")
                return

            from user.historyaggregate import SunEventProvider, station_location
            start_time = time.time()
            html_root = os.path.join(self.config_dict['WEEWX_ROOT'], self.skin_dict['HTML_ROOT'])
            root = hw.data_root(html_root)
            state_directory = hw.state_dir(self.config_dict, root, config.state_root)
            week_start = resolve_week_start(self.config_dict, self.stn_info)
            zone = hp.StationZone.detect()
            archive_interval = int(self.config_dict.get('StdArchive', {}).get('archive_interval', 300))
            location = station_location(self.config_dict, self.stn_info)
            sun_events = SunEventProvider(self.config_dict, self.skin_dict, config.show_daynight,
                                          config.transition_angle, location)
            written = generate_mutable(root, state_directory, config, zone, week_start, time.time(),
                                       self.db_binder.get_manager, default_binding, sun_events,
                                       archive_interval)
            log.info("PeriodDataGenerator: wrote %d current/rolling files for %s in %.2f seconds",
                     len(written), self.skin_dict.get('REPORT_NAME'), time.time() - start_time)
            if config.generate_history:
                self.start_worker(root, state_directory, config, location)
            else:
                log.info("PeriodDataGenerator: historical period generation disabled for report %s",
                         self.skin_dict.get('REPORT_NAME'))

        def start_worker(self, root, state_directory, config, location=None):
            """Start the backfill worker process when work is due (it never blocks the report)."""
            from user import historybackfill
            try:
                week_start = resolve_week_start(self.config_dict, self.stn_info)
                current_hash = config_hash(config, week_start, hp.StationZone.detect())
                if not historybackfill.needs_run(state_directory, current_hash, time.time()):
                    return
                config_path = self.config_dict.get('config_path')
                if not config_path:
                    log.warning("PeriodDataGenerator: config_path unknown, backfill worker not started")
                    return
                historybackfill.write_job(state_directory, {
                    'config_path': config_path,
                    'root': root,
                    'state_dir': state_directory,
                    'default_binding': self.skin_dict.get('data_binding', 'wx_binding'),
                    'week_start': week_start,
                    'station_location': location,
                    'period_charts': self.skin_dict['Charts'],
                    'skin': {'Skyfield': self.skin_dict.get('Skyfield', {})},
                })
                historybackfill.spawn(state_directory)
            except Exception:
                hw.log_failure(log, "PeriodDataGenerator: could not start backfill worker")

except ImportError:  # pragma: no cover - only without WeeWX (pure unit tests)
    PeriodDataGenerator = None
