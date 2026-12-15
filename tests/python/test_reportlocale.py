import locale

import pytest

from user import reportlocale


@pytest.fixture
def fake_locale(monkeypatch):
    state = {'current': 'de_DE.UTF-8', 'installed': {'de_DE.UTF-8', 'en_US.UTF-8', 'en_GB.UTF-8'}}

    def setlocale(category, name=None):
        if name is None:
            return state['current']
        if name not in state['installed']:
            raise locale.Error('unsupported locale setting')
        state['current'] = name
        return name

    monkeypatch.setattr(reportlocale.locale, 'setlocale', setlocale)
    monkeypatch.setattr(reportlocale, '_warned', set())
    return state


def test_applies_locale_when_lang_is_no_locale(fake_locale):
    assert reportlocale.apply_report_locale({'lang': 'en', 'locale': 'en_US'}) == 'en_US.UTF-8'
    assert fake_locale['current'] == 'en_US.UTF-8'


def test_keeps_full_locale_from_lang(fake_locale):
    fake_locale['current'] = 'en_GB.UTF-8'
    assert reportlocale.apply_report_locale({'lang': 'en_GB.UTF-8', 'locale': 'en_US'}) == 'en_GB.UTF-8'


def test_without_locale_option_nothing_changes(fake_locale):
    assert reportlocale.apply_report_locale({'lang': 'en'}) == 'de_DE.UTF-8'


def test_missing_locale_keeps_current_and_warns(fake_locale, caplog):
    assert reportlocale.apply_report_locale({'lang': 'fr', 'locale': 'fr_FR'}) == 'de_DE.UTF-8'
    assert 'fr_FR' in caplog.text
