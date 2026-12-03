#set $si_station_uptime = $station_info_value($station.uptime, long_form=True)
#set $si_server_uptime = $station_info_value($station.os_uptime, long_form=True)
<div class="row $global_station_info_classes $station_info_class($si_station_uptime)" data-station-info-row>
    <div class="col-2" data-station-info-for="stationInfoStationUptime">
        <i class="bi-clock-history fs-4" title="$gettext('Station Uptime')"></i>
    </div>
    <div class="col-10" data-station-info-for="stationInfoStationUptime">
        <div class="text-nowrap"><span id="stationInfoStationUptime">$si_station_uptime</span></div>
    </div>
</div>
<div class="row $global_station_info_classes $station_info_class($si_server_uptime)" data-station-info-row>
    <div class="col-2" data-station-info-for="stationInfoServerUptime">
        <i class="bi-clock-history fs-4" title="$gettext('Server Uptime')"></i>
    </div>
    <div class="col-10" data-station-info-for="stationInfoServerUptime">
        <div class="text-nowrap"><span id="stationInfoServerUptime">$si_server_uptime</span></div>
    </div>
</div>

<script type="text/javascript">
#raw
updateFunctions.push(
    function(reportData) {
        setStationInfoValue("stationInfoStationUptime", reportData.stationInfo.stationUptime);
        setStationInfoValue("stationInfoServerUptime", reportData.stationInfo.stationOSUptime);
    }
);
#end raw
</script>
