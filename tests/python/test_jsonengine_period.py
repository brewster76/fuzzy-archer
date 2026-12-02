import types

import pytest


def make_generator(skin_dict):
    jsonengine = pytest.importorskip('user.jsonengine')
    gen = types.SimpleNamespace(
        skin_dict=skin_dict,
        config_dict={'Station': {'week_start': '0'}, 'StdArchive': {'archive_interval': '300'}},
        stn_info=None,
        units_dict={'Groups': {'group_temperature': 'degree_C'},
                    'TimeFormats': {'period_title_month': '%B %Y'}},
        labels_dict={'Generic': {'outTemp': 'Außentemperatur'}},
        frontend_data={'gauges': 'unchanged'})
    return jsonengine, gen


def test_add_period_data():
    pytest.importorskip('weewx')
    skin = {'Charts': {'chart_items': ['outTemp'], 'outTemp': {'outTemp': {}}}}
    jsonengine, gen = make_generator(skin)
    config = jsonengine.JSONGenerator.charts_config(gen)
    jsonengine.JSONGenerator.add_period_data(gen, config)
    data = gen.frontend_data
    assert data['gauges'] == 'unchanged'
    series = data['period_charts']['charts']['outTemp']['series']['outTemp']
    assert series['label'] == 'Außentemperatur'
    assert series['target_unit'] == 'degree_C'
    assert data['period_config']['week_start'] == 0
    assert data['period_titles']['month'] == '%B %Y'
    assert len(data['period_titles']['month_names']) == 12


def test_add_period_data_without_section_or_on_error():
    pytest.importorskip('weewx')
    jsonengine, gen = make_generator({})
    assert jsonengine.JSONGenerator.charts_config(gen) is None
    jsonengine, gen = make_generator({'Charts': {'chart_items': ['outTemp'], 'outTemp': {'outTemp': {}}}})
    gen.config_dict['Station']['week_start'] = '9'  # invalid -> keys omitted, gauges untouched
    jsonengine.JSONGenerator.add_period_data(gen, jsonengine.JSONGenerator.charts_config(gen))
    assert set(gen.frontend_data) == {'gauges'}


def test_legacy_chart_sections_are_ignored(caplog):
    pytest.importorskip('weewx')
    jsonengine, gen = make_generator({'LiveCharts': {'live_chart_items': ['outTemp']}})
    gen.skin_dict['REPORT_NAME'] = 'jsonengine-legacy'
    assert jsonengine.JSONGenerator.charts_config(gen) is None
    assert 'LiveCharts' in caplog.text


def test_live_history_of_unknown_obs_type_is_empty(tmp_path):
    weewx = pytest.importorskip('weewx')
    import weewx.manager
    import weewx.schemas.wview
    jsonengine = pytest.importorskip('user.jsonengine')
    manager = weewx.manager.DaySummaryManager.open_with_create(
        {'driver': 'weedb.sqlite', 'database_name': str(tmp_path / 'weewx.sdb')}, schema=weewx.schemas.wview.schema)
    try:
        manager.addRecord({'dateTime': 1767229200, 'usUnits': weewx.US, 'interval': 5, 'outTemp': 50.0})
        gen = types.SimpleNamespace(
            frontend_data={}, first_timestamp=1767225600, lastGoodStamp=1767229200,
            db_binder=types.SimpleNamespace(get_manager=lambda binding=None: manager),
            get_target_unit=lambda obs: '')
        result = jsonengine.JSONGenerator.gen_history_data(
            gen, 'lightning_strike_count', {}, None)
        assert result == (1, [])
    finally:
        manager.close()


def test_live_gauge_data_items_include_radar_observations_only_when_enabled():
    pytest.importorskip('weewx')
    jsonengine = pytest.importorskip('user.jsonengine')
    gauges = {'live_gauge_items': ['outTemp', 'windSpeed'], 'wind_radar': {'enabled': 'false'}}
    assert jsonengine.live_gauge_data_items(gauges) == ['outTemp', 'windSpeed']

    gauges['wind_radar']['enabled'] = 'true'
    assert jsonengine.live_gauge_data_items(gauges) == [
        'outTemp', 'windSpeed', 'windDir', 'windGust']


def test_utc_offset_string():
    jsonengine = pytest.importorskip('user.jsonengine')
    assert jsonengine.utc_offset_string(3600) == '+01:00'
    assert jsonengine.utc_offset_string(0) == '+00:00'
    assert jsonengine.utc_offset_string(19800) == '+05:30'
    assert jsonengine.utc_offset_string(-12600) == '-03:30'
    assert jsonengine.utc_offset_string(-18000.0) == '-05:00'


def test_empty_database_generates_nothing(tmp_path):
    weewx = pytest.importorskip('weewx')
    import weewx.manager
    import weewx.schemas.wview
    jsonengine = pytest.importorskip('user.jsonengine')
    manager = weewx.manager.DaySummaryManager.open_with_create(
        {'driver': 'weedb.sqlite', 'database_name': str(tmp_path / 'weewx.sdb')}, schema=weewx.schemas.wview.schema)
    try:
        gen = types.SimpleNamespace(
            skin_dict={'JSONGenerator': {'enabled': 'true'}, 'LiveGauges': {},
                       'Units': {'Groups': {}}, 'Labels': {}},
            config_dict={}, db_binder=types.SimpleNamespace(get_manager=lambda binding=None: manager))
        gen.setup = lambda: jsonengine.JSONGenerator.setup(gen)
        gen.gen_data = lambda: pytest.fail('gen_data must not run without archive records')
        jsonengine.JSONGenerator.run(gen)
        assert gen.lastGoodStamp is None
    finally:
        manager.close()


def test_live_observation_points_and_daily_extremes(tmp_path):
    weewx = pytest.importorskip('weewx')
    import zoneinfo
    import weewx.manager
    import weewx.schemas.wview
    jsonengine = pytest.importorskip('user.jsonengine')
    from user.historyperiods import StationZone
    zone = StationZone(zoneinfo.ZoneInfo('Europe/Berlin'), 'Europe/Berlin')
    manager = weewx.manager.DaySummaryManager.open_with_create(
        {'driver': 'weedb.sqlite', 'database_name': str(tmp_path / 'weewx.sdb')}, schema=weewx.schemas.wview.schema)
    midnight = zone.day_start(__import__('datetime').date(2026, 1, 2))
    try:
        for i, value in enumerate([40.0, 55.0, 30.0, 45.0]):
            manager.addRecord({'dateTime': midnight - 600 + i * 300, 'usUnits': weewx.US, 'interval': 5,
                               'outTemp': value})
        binder = types.SimpleNamespace(get_manager=lambda binding=None: manager)
        spec = {'data_binding': 'wx_binding', 'data_type': 'outTemp', 'extremes': ['max']}
        obs = jsonengine.live_observation(binder, spec, zone, midnight - 900, midnight + 300)
        assert obs['unit'] == 'degree_F'
        assert [p[2] for p in obs['points']] == [40, 55, 30, 45]
        assert obs['points'][0][:2] == [midnight - 900, midnight - 600]
        assert [e['start'] for e in obs['extremes']] == [midnight - 86400, midnight]
        assert obs['extremes'][0]['max'] == [55, midnight - 300]
        assert obs['extremes'][1]['max'] == [45, midnight + 300]
        assert obs['extremes'][0]['min'] is None
        missing = jsonengine.live_observation(binder, dict(spec, data_type='lightning_strike_count'), zone,
                                              midnight - 900, midnight + 300)
        assert missing['points'] == [] and missing['extremes'] == []
    finally:
        manager.close()
