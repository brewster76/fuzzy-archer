from user.historyconfig import ChartsConfig, default_statistics

SECTION = {
    'chart_items': ['outTemp', 'rain', 'windDir', 'missing', 'broken'],
    'refresh': {'week': '600'},
    'defaults': {'week': {'line': '1800'}},
    'outTemp': {
        'animation': 'false',
        'outTemp': {'lineColor': '#b44242', 'day': {'aggregateInterval': 'PT5M'}},
        'min_outTemp': {'obs_type': 'outTemp', 'seriesName': 'Daily minimum'},
        'dewpoint': {'statistics': 'min, max', 'year': {'show': 'false'}},
    },
    'rain': {'rain': {'plotType': 'bar', 'aggregateType': 'sum', 'aggregateInterval': '1800',
                      'year': {'aggregateInterval': 'P1D'}}},
    'windDir': {'windDir': {'symbol': 'circle'}},
    'broken': {'UV': {'plotType': 'bar'}},
}


def config():
    return ChartsConfig(SECTION, 'wx_binding')


def test_options_and_defaults():
    c = config()
    assert c.generate
    assert not c.generate_history
    assert c.data_url == 'historic_data'
    assert c.gap_threshold == 1
    assert c.refresh == {'day': 0, 'week': 600, 'month': 10800, 'year': 21600}
    assert c.view_resolutions['week'] == {'line': 'PT30M', 'bar': 'PT1H'}
    assert [ch.chart_id for ch in c.charts] == ['outTemp', 'rain', 'windDir']
    assert len(c.errors) == 2  # missing section, bar without aggregateType
    assert any('UV' in e for e in c.errors)


def test_gap_threshold_validation():
    assert ChartsConfig({'gap_threshold': '2.5'}).gap_threshold == 2.5
    for threshold in ('-1', '100.1', 'nan'):
        try:
            ChartsConfig({'gap_threshold': threshold})
        except ValueError as error:
            assert 'gap_threshold' in str(error)
        else:
            raise AssertionError('Expected invalid gap_threshold %s to be rejected' % threshold)


def test_priority_and_keys():
    c = config()
    temp = c.charts[0].series[0].views
    assert temp['day'].key == 'wx_binding/outTemp/avg/PT5M'
    assert temp['week'].key == 'wx_binding/outTemp/avg/PT30M'
    assert temp['year'].key == 'wx_binding/outTemp/avg/P1D'
    minimum = c.charts[0].series[1].views
    assert minimum['day'].key == 'wx_binding/outTemp/none/native'
    rain = c.charts[1].series[0].views
    assert rain['day'].key == 'wx_binding/rain/sum/PT30M'
    assert rain['year'].key == 'wx_binding/rain/sum/P1D'
    assert rain['week'].statistics == ['sum', 'max']
    wind = c.charts[2].series[0].views
    assert wind['day'].key == 'wx_binding/windDir/none/native'
    assert wind['day'].statistics == ['vecavg', 'vecdir']
    assert wind['week'].key == 'wx_binding/wind/vecdir/PT30M'
    assert wind['week'].obs_key == 'wx_binding/wind'


def test_view_plan_union_and_dedupe():
    section = dict(SECTION)
    section['chart_items'] = ['outTemp', 'copy']
    section['copy'] = {'outTemp': {'statistics': 'sum'}}
    c = ChartsConfig(section, 'wx_binding')
    series, observations = c.view_plan('month')
    assert list(series) == ['wx_binding/outTemp/avg/PT2H', 'wx_binding/dewpoint/avg/PT2H']
    assert observations['wx_binding/outTemp']['statistics'] == ['min', 'max', 'avg', 'sum']
    assert observations['wx_binding/dewpoint']['statistics'] == ['min', 'max']
    year_series, year_observations = c.view_plan('year')
    assert list(year_series) == ['wx_binding/outTemp/avg/P1D']
    assert 'wx_binding/dewpoint' not in year_observations


def test_frontend_export():
    exported = frontend_charts(config(), lambda data_type: 'group_temperature', lambda group: 'degree_C',
                               {'outTemp': 'Outside temperature'})
    assert exported['order'] == ['outTemp', 'rain', 'windDir']
    series = exported['charts']['outTemp']['series']['outTemp']
    assert series['lineColor'] == '#b44242'
    assert series['views']['week']['resolution'] == 'PT30M'
    assert series['views']['year']['show'] is True
    minimum = exported['charts']['outTemp']['series']['min_outTemp']
    assert minimum['data_type'] == 'outTemp'
    assert minimum['label'] == 'Daily minimum'
    dewpoint = exported['charts']['outTemp']['series']['dewpoint']
    assert dewpoint['views']['year']['show'] is False
    assert exported['charts']['outTemp']['animation'] == 'false'
    assert frontend_config(config(), 6, 300)['generate_history'] is False


def test_generate_history_option():
    c = ChartsConfig({'generate': 'true', 'generate_history': 'false'})
    assert c.generate is True
    assert c.generate_history is False
    assert frontend_config(c, 6, 300)['generate_history'] is False
    assert ChartsConfig({'generate_history': 'true'}).generate_history is True


def test_default_statistics():
    assert default_statistics('sum', 'rain') == ['sum', 'max']
    assert default_statistics('vecdir', 'wind') == ['vecavg', 'vecdir']
    assert default_statistics(None, 'outTemp') == ['min', 'max', 'avg']


# --- weewxData.json additions -----------------------------------------------------------------

import datetime as _dt

from user.historyconfig import (frontend_charts, frontend_config, locale_date_pattern, period_titles,
                                resolve_title_format)

GERMAN = {'%x': '22.11.2033', '%B': 'November', '%b': 'Nov', '%A': 'Dienstag', '%a': 'Di'}


def german_strftime(fmt, date=None):
    if date is not None and date != _dt.date(2033, 11, 22):
        months = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September',
                  'Oktober', 'November', 'Dezember']
        days = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']
        return {'%B': months[date.month - 1], '%b': months[date.month - 1][:3],
                '%A': days[date.weekday()], '%a': days[date.weekday()][:2]}[fmt]
    return GERMAN[fmt]


def test_locale_date_pattern():
    assert locale_date_pattern(lambda f: {'%x': '22.11.2033'}.get(f, '')) == '%d.%m.%Y'
    assert locale_date_pattern(lambda f: {'%x': '11/22/33'}.get(f, '')) == '%m/%d/%y'
    assert locale_date_pattern(lambda f: {'%x': '2033-11-22'}.get(f, '')) == '%Y-%m-%d'
    assert locale_date_pattern(lambda f: {'%x': '22 November 2033 (100%)', '%B': 'November'}.get(f, '')) \
           == '%d %B %Y (100%%)'
    assert '%' in locale_date_pattern()  # active locale of the test process


def test_resolve_title_format():
    assert resolve_title_format('%x', '%d.%m.%Y') == '%d.%m.%Y'
    assert resolve_title_format('KW ab %x %% %B', '%d.%m.%Y') == 'KW ab %d.%m.%Y %% %B'
    assert resolve_title_format('100%', 'p') == '100%'


def test_period_titles():
    titles = period_titles({'period_title_month': '%B %Y', 'period_title_week': ['%a', ' %x']}, german_strftime)
    assert titles['day'] == '%d.%m.%Y'
    assert titles['year'] == '%Y'
    assert titles['month'] == '%B %Y'
    assert titles['week'] == '%a,  %d.%m.%Y'
    assert titles['month_names'][2] == 'März'
    assert len(titles['month_abbr']) == 12
    assert titles['day_names'][0] == 'Montag'
    assert titles['day_abbr'][6] == 'So'
    assert period_titles(None, german_strftime)['week'] == '%d.%m.%Y'
    assert titles['formats'] == {'day': '%x', 'week': '%a,  %x', 'month': '%B %Y', 'year': '%Y'}


def test_frontend_charts_and_config():
    section = {'chart_items': ['wind', 'rain'],
               'wind': {'windDir': {'plotType': 'scatter'}, 'windSpeed': {'seriesName': 'Mean'}},
               'rain': {'rain': {'plotType': 'bar', 'aggregateType': 'sum'}}}
    config = ChartsConfig(section, 'wx_binding')
    groups = {'windDir': 'group_direction', 'windSpeed': 'group_speed', 'rain': 'group_rain'}
    units = {'group_direction': 'degree_compass', 'group_speed': 'km_per_hour', 'group_rain': 'mm'}
    charts = frontend_charts(config, groups.get, units.get, {'windDir': 'Windrichtung', 'rain': 'Regen'})
    assert charts['order'] == ['wind', 'rain']
    wind_dir = charts['charts']['wind']['series']['windDir']
    assert wind_dir['label'] == 'Windrichtung'
    assert wind_dir['target_unit'] == 'degree_compass'
    assert wind_dir['views']['week']['key'] == 'wx_binding/wind/vecdir/PT15M'
    assert wind_dir['views']['week']['obs_group'] == 'group_direction'
    speed = charts['charts']['wind']['series']['windSpeed']
    assert speed['label'] == 'Mean'
    assert speed['views']['day']['target_unit'] == 'km_per_hour'
    assert charts['charts']['rain']['series']['rain']['views']['month']['key'] == 'wx_binding/rain/sum/P1D'
    cfg = frontend_config(config, 6, '300')
    assert cfg['week_start'] == 6
    assert cfg['archive_interval'] == 300
    assert cfg['data_url'] == 'historic_data'
    assert cfg['refresh']['week'] == 3600
    assert cfg['view_resolutions']['day']['line'] == 'native'
    assert cfg['gap_threshold'] == 1
    import json
    json.dumps(charts), json.dumps(cfg)


def test_data_references_share_the_grid_and_are_generated_when_hidden():
    section = {
        'chart_items': ['lightning'],
        'lightning': {
            'lightning_distance': {'plotType': 'scatter', 'dataReferences': 'lightning_strike_count',
                                   'aggregateType': 'avg', 'week': {'aggregateInterval': 'PT1H'}},
            'lightning_strike_count': {'plotType': 'bar', 'aggregateType': 'sum',
                                       'aggregateInterval': 'P1D', 'month': {'show': 'false'}},
            'other': {'dataReferences': 'unknown'},
        },
    }
    c = ChartsConfig(section, 'wx_binding')
    count = c.charts[0].series[1].views
    assert count['day'].key == 'wx_binding/lightning_strike_count/none/native'
    assert count['week'].key == 'wx_binding/lightning_strike_count/sum/PT1H'
    assert count['month'].key == 'wx_binding/lightning_strike_count/sum/PT2H'
    assert count['month'].statistics == ['sum', 'max']
    assert not count['month'].show and count['month'].needed
    assert count['year'].key == 'wx_binding/lightning_strike_count/sum/P1D'
    month_series, _ = c.view_plan('month')
    assert 'wx_binding/lightning_strike_count/sum/PT2H' in month_series
    assert not c.errors


def test_per_view_plot_type():
    section = {
        'chart_items': ['temp', 'bad'],
        'temp': {'outTemp': {'week': {'plotType': 'bar', 'aggregateType': 'max'},
                             'month': {'plotType': 'scatter'}}},
        'bad': {'outTemp': {'week': {'plotType': 'bar'}}, 'other': {'day': {'plotType': 'pie'}}},
    }
    c = ChartsConfig(section, 'wx_binding')
    views = c.charts[0].series[0].views
    assert [views[v].plot_type for v in ('day', 'week', 'month', 'year')] == ['line', 'bar', 'scatter', 'line']
    assert views['week'].key == 'wx_binding/outTemp/max/PT1H'     # bar default resolution of the view
    assert views['month'].key == 'wx_binding/outTemp/avg/PT2H'    # line/scatter default
    assert views['week'].to_dict()['plot_type'] == 'bar'
    assert [ch.chart_id for ch in c.charts] == ['temp']
    assert any('needs aggregateType' in e for e in c.errors)
    assert any("unknown plotType 'pie'" in e for e in c.errors)


def test_show_empty_start_date_is_validated():
    section = {'chart_items': ['a', 'b'],
               'a': {'showEmpty': 'true', 'showEmptyStartDate': ' 2024-03-01 ', 'outTemp': {}},
               'b': {'showEmpty': 'true', 'showEmptyStartDate': '01.03.2024', 'outTemp': {}}}
    c = ChartsConfig(section, 'wx_binding')
    assert c.charts[0].options['showEmptyStartDate'] == '2024-03-01'
    assert 'showEmptyStartDate' not in c.charts[1].options
    assert any('showEmptyStartDate' in e for e in c.errors)


def test_series_show_empty_start_date_is_validated():
    section = {'chart_items': ['a'],
               'a': {'outTemp': {'showEmpty': 'true', 'showEmptyStartDate': ' 2024-03-01 '},
                     'dewpoint': {'showEmpty': 'true', 'showEmptyStartDate': '01.03.2024'}}}
    c = ChartsConfig(section, 'wx_binding')
    series = {s.series_id: s for s in c.charts[0].series}
    assert series['outTemp'].options['showEmptyStartDate'] == '2024-03-01'
    assert 'showEmptyStartDate' not in series['dewpoint'].options
    assert any('[[a]] [[[dewpoint]]]: showEmptyStartDate' in e for e in c.errors)


def test_series_show_is_inherited_by_views_and_overridden_per_view():
    section = {'chart_items': ['a'],
               'a': {'pm1_0': {'show': 'false', 'week': {'show': 'true'}},
                     'pm2_5': {'day': {'show': 'false'}}}}
    c = ChartsConfig(section, 'wx_binding')
    series = {s.series_id: s for s in c.charts[0].series}
    assert {v: series['pm1_0'].views[v].show for v in ('live', 'day', 'week', 'month', 'year')} == \
        {'live': False, 'day': False, 'week': True, 'month': False, 'year': False}
    assert {v: series['pm2_5'].views[v].show for v in ('live', 'day', 'week', 'month', 'year')} == \
        {'live': True, 'day': False, 'week': True, 'month': True, 'year': True}
    frontend = c.to_frontend()['charts']['a']['series']['pm1_0']['views']
    assert frontend['day']['show'] is False and frontend['week']['show'] is True

def test_live_view_defaults_chart_views_and_live_observations():
    from user.historyconfig import ChartsConfig
    section = {
        'chart_items': ['temp', 'rain', 'wind', 'daily'],
        'temp': {'outTemp': {'showMaxMarkPoint': 'true', 'payload_key': 'outTemp_C'},
                 'max_outTemp': {'data_type': 'outTemp', 'aggregateType': 'max', 'aggregateInterval': 'P1D',
                                 'live': {'show': 'false'}}},
        'rain': {'rain': {'plotType': 'bar', 'aggregateType': 'sum'}},
        'wind': {'windDir': {'plotType': 'scatter'}},
        'daily': {'live': {'show': 'false', 'height': '200px'}, 'outHumidity': {}},
    }
    c = ChartsConfig(section, 'wx_binding')
    assert not c.errors
    temp = c.charts[0]
    assert temp.series[0].views['live'].resolution == 'native'
    assert temp.series[1].views['live'].resolution == 'native'   # P1D inherited -> live default
    assert temp.series[1].views['live'].show is False
    assert c.charts[1].series[0].views['live'].resolution == 'PT30M'
    assert c.charts[3].shown_in('live') is False and c.charts[3].shown_in('day') is True
    series, _ = c.view_plan('live')
    assert not any('outHumidity' in k for k in series)
    live = c.live_observations()
    assert live['wx_binding/outTemp']['extremes'] == ['max']
    assert set(live) == {'wx_binding/outTemp', 'wx_binding/rain', 'wx_binding/windDir', 'wx_binding/windSpeed'}
    front = c.to_frontend()
    assert front['charts']['daily']['views']['live'] == {'show': False, 'height': '200px'}
    assert front['charts']['temp']['series']['outTemp']['payload_key'] == 'outTemp_C'
    assert 'live' in front['charts']['temp']['series']['outTemp']['views']


def test_explicit_daily_resolution_in_live_view_is_an_error():
    from user.historyconfig import ChartsConfig
    c = ChartsConfig({'chart_items': ['t'], 't': {'outTemp': {'live': {'aggregateInterval': 'P1D'}}}}, 'wx_binding')
    assert c.errors and not c.charts


def test_live_changes_do_not_change_the_signature():
    from user.historyconfig import ChartsConfig
    a = ChartsConfig({'chart_items': ['t'], 't': {'outTemp': {}}}, 'wx_binding')
    b = ChartsConfig({'chart_items': ['t'], 't': {'outTemp': {'live': {'show': 'false'}}}}, 'wx_binding')
    assert a.signature() == b.signature()


def test_legacy_sections_are_reported(caplog):
    from user.historyconfig import warn_legacy_sections
    warn_legacy_sections({'LiveCharts': {}, 'PeriodCharts': {}}, 'legacy-test')
    assert 'LiveCharts' in caplog.text and 'PeriodCharts' not in caplog.text
