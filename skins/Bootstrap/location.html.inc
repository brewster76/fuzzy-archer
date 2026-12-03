#set $si_altitude = $station_info_value($station.altitude)
<div class="row $global_station_info_classes">
    <div class="col-2">
        <i class="bi-globe2 fs-4" title="$gettext('Latitude'), $gettext('Longitude')"></i>
    </div>
    <div class="col-4">
        <div class="text-nowrap">$station.latitude[0].lstrip('0')&deg; $station.latitude[1]' $station.latitude[2]</div>
        <div class="text-nowrap">$station.longitude[0].lstrip('0')&deg; $station.longitude[1]' $station.longitude[2]</div>
    </div>
    #if $si_altitude is not None
    <div class="col-2">
        <i class="bi-arrow-bar-down fs-4" title="$gettext('Altitude')"></i>
    </div>
    <div class="col-4">
        <div class="text-nowrap">$si_altitude</div>
    </div>
    #end if
</div>
