#set $si_sunrise = $station_info_value($almanac.sunrise)
#set $si_sunset = $station_info_value($almanac.sunset)
<div class="row $global_station_info_classes $station_info_class($si_sunrise, $si_sunset)" data-station-info-row>
    <div class="col-2 $station_info_class($si_sunrise)" data-station-info-for="stationInfoSunRise">
        <i class="bi-sunrise fs-4" title="$gettext('Sunrise')"></i>
    </div>
    <div class="col-4 $station_info_class($si_sunrise)" data-station-info-for="stationInfoSunRise">
        <div class="text-nowrap"><span id="stationInfoSunRise">$si_sunrise</span></div>
    </div>
    <div class="col-2 $station_info_class($si_sunset)" data-station-info-for="stationInfoSunSet">
        <i class="bi-sunset fs-4" title="$gettext('Sunset')"></i>
    </div>
    <div class="col-4 $station_info_class($si_sunset)" data-station-info-for="stationInfoSunSet">
        <div class="text-nowrap"><span id="stationInfoSunSet">$si_sunset</span></div>
    </div>
</div>

<script type="text/javascript">
#raw
updateFunctions.push(
    function(reportData) {
        setStationInfoValue("stationInfoSunRise", reportData.stationInfo.sunrise);
        setStationInfoValue("stationInfoSunSet", reportData.stationInfo.sunset);
    }
);
#end raw
</script>
