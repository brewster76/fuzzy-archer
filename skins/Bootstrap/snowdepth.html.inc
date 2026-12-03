#set $si_snow_depth = $station_info_value($current.snowDepth)
<div class="row $global_station_info_classes $station_info_class($si_snow_depth)" data-station-info-row>
    <div class="col-2" data-station-info-for="stationInfoSnowDepth">
        <i class="bi-snow fs-4" title="$Labels.Generic.get('snowDepth', 'Snow depth')"></i>
    </div>
    <div class="col-10" data-station-info-for="stationInfoSnowDepth">
        <div class="text-nowrap"><span id="stationInfoSnowDepth">$si_snow_depth</span></div>
    </div>
</div>

<script type="text/javascript">
#raw
updateFunctions.push(
    function(reportData) {
        setStationInfoValue("stationInfoSnowDepth", reportData.stationInfo.snowDepth);
    }
);
#end raw
</script>
