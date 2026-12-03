#set $si_moon_phase = $station_info_value($almanac.moon_phase)
#set $si_moon_fullness = $station_info_value($almanac.moon_fullness)
#if $almanac.hasExtras
#set $si_moonrise = $station_info_value($almanac.moon.rise)
#set $si_moonset = $station_info_value($almanac.moon.set)
#else
#set $si_moonrise = None
#set $si_moonset = None
#end if
<div class="row $global_station_info_classes $station_info_class($si_moon_phase, $si_moonrise, $si_moonset)" data-station-info-row>
    <div class="col-2 $station_info_class($si_moon_phase)" data-station-info-for="stationInfoMoonPhase">
        <i class="bi-moon fs-4" title="$gettext('Moon Phase')"></i>
    </div>
    <div class="col-4 $station_info_class($si_moon_phase)" data-station-info-for="stationInfoMoonPhase">
        <div><span id="stationInfoMoonPhase">$si_moon_phase</span><span class="$station_info_class($si_moon_fullness)" data-station-info-for="stationInfoMoonFullness"> (<span id="stationInfoMoonFullness">$si_moon_fullness</span>%)</span></div>
    </div>
    <div class="col-6">
        <div class="text-nowrap $station_info_class($si_moonrise)" data-station-info-for="stationInfoMoonRise"><i class="bi-arrow-up-short fs-6" title="$gettext('Moonrise')"></i><span id="stationInfoMoonRise">$si_moonrise</span></div>
        <div class="text-nowrap $station_info_class($si_moonset)" data-station-info-for="stationInfoMoonSet"><i class="bi-arrow-down-short fs-6" title="$gettext('Moonset')"></i><span id="stationInfoMoonSet">$si_moonset</span></div>
    </div>
</div>

<script type="text/javascript">
#raw
updateFunctions.push(
    function(reportData) {
        setStationInfoValue("stationInfoMoonPhase", reportData.stationInfo.moonPhase);
        setStationInfoValue("stationInfoMoonFullness", reportData.stationInfo.moonFullness);
        setStationInfoValue("stationInfoMoonRise", reportData.stationInfo.moonrise);
        setStationInfoValue("stationInfoMoonSet", reportData.stationInfo.moonset);
    }
);
#end raw
</script>
