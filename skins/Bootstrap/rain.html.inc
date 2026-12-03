#set $si_rain = {}
#set $si_rain['stationInfoDayRain'] = $station_info_value($day.rain.sum, $day.rain.has_data)
#set $si_rain['stationInfo24hrain'] = $station_info_value($span(hour_delta=24).rain.sum, $span(hour_delta=24).rain.has_data)
#set $si_rain['stationInfoWeekRain'] = $station_info_value($week.rain.sum, $week.rain.has_data)
#set $si_rain['stationInfo72hrain'] = $station_info_value($span(hour_delta=72).rain.sum, $span(hour_delta=72).rain.has_data)
#set $si_rain['stationInfoMonthRain'] = $station_info_value($month.rain.sum, $month.rain.has_data)
#set $si_rain['stationInfo30dayRain'] = $station_info_value($span(day_delta=30).rain.sum, $span(day_delta=30).rain.has_data)
#set $si_rain['stationInfoYearRain'] = $station_info_value($rainyear.rain.sum, $rainyear.rain.has_data)
#set $si_rain['stationInfo365DayRain'] = $station_info_value($span(day_delta=365).rain.sum, $span(day_delta=365).rain.has_data)
#set $si_rain_columns = [[('stationInfoDayRain', $gettext('Today')), ('stationInfo24hrain', $gettext('24h'))], [('stationInfoWeekRain', $gettext('This week')), ('stationInfo72hrain', $gettext('72h'))], [('stationInfoMonthRain', $gettext('This month')), ('stationInfo30dayRain', $span(day_delta=30).length.day.format("%d"))], [('stationInfoYearRain', $gettext('This year')), ('stationInfo365DayRain', $span(day_delta=365).length.day.format("%d"))]]
#set $si_rain_widths = [2, 2, 3, 3]
<div class="row $global_station_info_classes $station_info_class(list($si_rain.values()))" data-station-info-row>
    <div class="col-2">
        <i class="bi-cloud-rain fs-4" title="$Labels.Generic['rain']"></i>
    </div>
    #for $si_index, $si_column in enumerate($si_rain_columns)
    <div class="col-$si_rain_widths[$si_index]">
        #for $si_id, $si_header in $si_column
        <div class="stationInfoRainItem $station_info_class($si_rain[$si_id])" data-station-info-for="$si_id">
            <div class="text-nowrap fw-bold stationInfoRainHeader">$si_header</div>
            <div class="text-nowrap"><span id="$si_id">$si_rain[$si_id]</span></div>
        </div>
        #end for
    </div>
    #end for
</div>

<script type="text/javascript">
#raw
updateFunctions.push(
    function(reportData) {
        setStationInfoValue("stationInfoDayRain", reportData.stationInfo.dayRain);
        setStationInfoValue("stationInfoWeekRain", reportData.stationInfo.weekRain);
        setStationInfoValue("stationInfoMonthRain", reportData.stationInfo.monthRain);
        setStationInfoValue("stationInfoYearRain", reportData.stationInfo.yearRain);
        setStationInfoValue("stationInfo24hrain", reportData.stationInfo["24hRain"]);
        setStationInfoValue("stationInfo72hrain", reportData.stationInfo["72hRain"]);
        setStationInfoValue("stationInfo30dayRain", reportData.stationInfo["30dRain"]);
        setStationInfoValue("stationInfo365DayRain", reportData.stationInfo["365dRain"]);
    }
);
#end raw
</script>
