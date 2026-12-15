#
# SPDX-License-Identifier: GPL-2.0-or-later
# Distributed under the terms of the GNU General Public License, version 2 or (at your
# option) any later version. See the file LICENSE for your rights.
#
"""Applies the skin option 'locale' to the process locale while a report runs.

WeeWX (5.1+) sets the process locale to the value of 'lang' for each report and restores it
afterwards. 'lang = en' is no valid locale name on most systems, so WeeWX silently falls back to
the system locale: an English report on a German system shows German weekday names
('Montag') and decimal commas. The language files set 'locale' (e.g. en_US), which is used here.

If 'lang' is a full locale name that WeeWX could set (e.g. 'lang = en_GB.UTF-8'), it is kept.
WeeWX restores the previous locale after the report, so other reports are not affected.
"""

import locale
import logging

log = logging.getLogger(__name__)

_warned = set()


def _language(name):
    return (name or '').split('.')[0].split('@')[0].split('_')[0].lower()


def _candidates(name):
    if '.' in name:
        return [name]
    return [name + '.UTF-8', name + '.utf8', name]


def apply_report_locale(skin_dict):
    """Sets the process locale to skin_dict['locale'], unless 'lang' is a full locale name that
    WeeWX could already apply. Returns the locale that is active afterwards."""
    wanted = str(skin_dict.get('locale', '') or '').strip()
    lang = str(skin_dict.get('lang', '') or '').strip()
    try:
        current = locale.setlocale(locale.LC_ALL)
    except locale.Error:
        current = ''
    if not wanted:
        return current
    if '_' in lang and _language(current) == _language(lang):
        return current
    for name in _candidates(wanted):
        try:
            return locale.setlocale(locale.LC_ALL, name)
        except locale.Error:
            continue
    if wanted not in _warned:
        _warned.add(wanted)
        log.warning("Locale '%s' of report '%s' is not installed, using '%s'. Install it "
                    "(see 'locale -a') or set 'locale' to an installed one.",
                    wanted, skin_dict.get('REPORT_NAME', ''), current)
    return current
