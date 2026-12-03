"""Station info templates show only valid values (set WEEWX_SRC)."""
import json
import os
import re
import types

import pytest

weewx = pytest.importorskip('weewx')
pytest.importorskip('Cheetah')
from Cheetah.Template import Template  # noqa: E402
import weewx.almanac  # noqa: E402
import weewx.manager  # noqa: E402
import weewx.tags  # noqa: E402
import weewx.units  # noqa: E402
from weewx.units import ValueHelper, ValueTuple  # noqa: E402

try:
    import schemas.wview as wview  # WeeWX 5
    import schemas.wview_extended as wview_extended
except ImportError:
    import weewx.schemas.wview as wview
    import weewx.schemas.wview_extended as wview_extended

from user.historygenerator import FormatCell  # noqa: E402

SKIN = os.path.join(os.path.dirname(__file__), '..', '..', 'skins', 'Bootstrap')
START = 1767225600  # 2026-01-01 00:00 UTC
STOP = START + 2 * 86400


def make_db(tmp_path, schema, record):
    manager = weewx.manager.DaySummaryManager.open_with_create(
        {'driver': 'weedb.sqlite', 'database_name': str(tmp_path / 'weewx.sdb')}, schema=schema)
    manager.addRecord(dict(record, dateTime=ts, usUnits=weewx.METRIC, interval=60)
                      for ts in range(START + 3600, STOP + 1, 3600))
    return manager


def search_list(manager, uptime=1000.0, os_uptime=None):
    formatter, converter = weewx.units.Formatter(), weewx.units.Converter()
    time_binder = weewx.tags.TimeBinder(lambda data_binding=None: manager, STOP,
                                        formatter=formatter, converter=converter)
    deltatime = lambda secs: ValueHelper(ValueTuple(secs, 'second', 'group_deltatime'), 'month', formatter, converter)
    station = types.SimpleNamespace(uptime=deltatime(uptime), os_uptime=deltatime(os_uptime),
                                    altitude=ValueHelper(ValueTuple(100, 'meter', 'group_altitude')),
                                    latitude=('047', '30.00', 'N'), longitude=('008', '30.00', 'E'))
    almanac = weewx.almanac.Almanac(STOP, 47.5, 8.5, formatter=formatter, converter=converter)
    current = weewx.tags.CurrentObj(lambda data_binding=None: manager, None, STOP, formatter, converter)
    return [time_binder, FormatCell(None),
            {'station': station, 'almanac': almanac, 'current': current, 'gettext': lambda text: text,
             'Labels': {'Generic': {'rain': 'Rain', 'snowDepth': 'Snow depth'}},
             'global_station_info_classes': 'stationInfo'}]


def render(name, searches):
    return str(Template(file=os.path.join(SKIN, name), searchList=searches))


def hidden(html, value_id):
    return [('d-none' in m.group(1)) for m in
            re.finditer(r'class="([^"]*)"[^>]*data-station-info-for="%s"' % value_id, html)]


def test_station_info_value_rejects_missing_values():
    cell = FormatCell(None)
    assert cell.station_info_value(None) is None
    assert cell.station_info_value(ValueHelper(ValueTuple(None, 'mm', 'group_rain'))) is None
    assert cell.station_info_value(ValueHelper(ValueTuple(float('nan'), 'mm', 'group_rain'))) is None
    assert cell.station_info_value(ValueHelper(ValueTuple(0.0, 'mm', 'group_rain'))) is not None
    assert cell.station_info_value(ValueHelper(ValueTuple(1.0, 'mm', 'group_rain')), has_data=False) is None
    assert cell.station_info_value('  ') is None
    assert cell.station_info_json(None) == 'null'
    assert json.loads(cell.station_info_json('Zunehmend')) == 'Zunehmend'
    assert cell.station_info_class(None, [None, None]) == 'd-none'
    assert cell.station_info_class(None, ['x']) == ''


def test_snow_depth_and_rain_are_shown_with_data(tmp_path):
    manager = make_db(tmp_path, wview_extended.schema, {'rain': 0.1, 'snowDepth': 12.0})
    try:
        searches = search_list(manager)
        snow = render('snowdepth.html.inc', searches)
        assert 'bi-snow' in snow and '>4.7' in snow  # 12 cm in the default US units
        assert hidden(snow, 'stationInfoSnowDepth') == [False, False]
        assert 'd-none' not in snow.split('\n')[0]
        rain = render('rain.html.inc', searches)
        assert hidden(rain, 'stationInfoDayRain') == [False]
        data = json.loads('{' + render('stationInfo.json.inc', searches) + '}')['stationInfo']
        assert data['snowDepth'].startswith('4.7') and data['dayRain'] is not None
        assert data['stationOSUptime'] is None and data['stationUptime'] is not None
    finally:
        manager.close()


def test_missing_values_are_hidden(tmp_path):
    # Legacy schema: no snowDepth column; rain only NULL
    manager = make_db(tmp_path, wview.schema, {'rain': None, 'outTemp': 5.0})
    try:
        searches = search_list(manager, uptime=None, os_uptime=None)
        snow = render('snowdepth.html.inc', searches)
        assert snow.lstrip().startswith('<div class="row stationInfo d-none"')
        rain = render('rain.html.inc', searches)
        assert rain.lstrip().startswith('<div class="row stationInfo d-none"')
        assert all(hidden(rain, 'stationInfo365DayRain'))
        uptime = render('uptime.html.inc', searches)
        assert uptime.count('d-none') == 2
        data = json.loads('{' + render('stationInfo.json.inc', searches) + '}')['stationInfo']
        assert data['snowDepth'] is None and data['dayRain'] is None and data['365dRain'] is None
        assert data['stationUptime'] is None
        assert data['sunrise'] is not None and data['moonPhase'] is not None
    finally:
        manager.close()
