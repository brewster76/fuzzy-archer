"stationInfo": {
#if $almanac.hasExtras
#set $si_moonrise = $almanac.moon.rise
#set $si_moonset = $almanac.moon.set
#else
#set $si_moonrise = None
#set $si_moonset = None
#end if
    "sunrise": $station_info_json($almanac.sunrise),
    "sunset": $station_info_json($almanac.sunset),
    "moonPhase": $station_info_json($almanac.moon_phase),
    "moonFullness": $station_info_json($almanac.moon_fullness),
    "moonrise": $station_info_json($si_moonrise),
    "moonset": $station_info_json($si_moonset),
    "stationUptime": $station_info_json($station.uptime, long_form=True),
    "stationOSUptime": $station_info_json($station.os_uptime, long_form=True),
    "dayRain": $station_info_json($day.rain.sum, $day.rain.has_data),
    "weekRain": $station_info_json($week.rain.sum, $week.rain.has_data),
    "monthRain": $station_info_json($month.rain.sum, $month.rain.has_data),
    "yearRain": $station_info_json($rainyear.rain.sum, $rainyear.rain.has_data),
    "24hRain": $station_info_json($span(hour_delta=24).rain.sum, $span(hour_delta=24).rain.has_data),
    "72hRain": $station_info_json($span(hour_delta=72).rain.sum, $span(hour_delta=72).rain.has_data),
    "30dRain": $station_info_json($span(day_delta=30).rain.sum, $span(day_delta=30).rain.has_data),
    "365dRain": $station_info_json($span(day_delta=365).rain.sum, $span(day_delta=365).rain.has_data),
    "snowDepth": $station_info_json($current.snowDepth)
}
