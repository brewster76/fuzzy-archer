#set $wind_radar = $LiveGauges.get('wind_radar', {})
## [Navigation] [[<page>]] show_gauges / show_station_info (default true), page matched like in nav.html.inc
#set $show_gauges = True
#set $show_station_info = True
#for $nav_item in $to_list($Navigation.get('navigation_items', []))
#if $nav_item in $filename and $nav_item in $Navigation
#set $show_gauges = str($Navigation[$nav_item].get('show_gauges', 'true')).strip().lower() != 'false'
#set $show_station_info = str($Navigation[$nav_item].get('show_station_info', 'true')).strip().lower() != 'false'
#end if
#end for
#set $has_gauges = $show_gauges and len($to_list($LiveGauges.get('live_gauge_items', []))) > 0
#set $has_wind_radar = $show_gauges and $wind_radar.get('enabled', 'false').lower == 'true'
#set $has_station_info = $show_station_info and len($to_list($StationInfo.get('station_info_items', []))) > 0
#if $has_gauges or $has_wind_radar or $has_station_info
<div id="gaugePanel" class="col-md-6 col-lg-5 col-xl-4 col-xxl-3 d-md-block $display_gauge_panel">
    #if $has_gauges
    <div class="row">
        <div class="col-12 text-center">
            <h1 class="currentConditions">$gettext("Current Conditions")</h1>
        </div>
    </div>
    #set $live_gauge_items = $to_list($LiveGauges.get('live_gauge_items', ['outTemp', 'barometer', 'windDir', 'outHumidity', 'windSpeed', 'windGust']))
    #set $count = 0
    #set $size = len($live_gauge_items)
    #for $gauge in $live_gauge_items
    #if $count % 2 == 0
    <div class="row">
    #end if
        <div class="col-6 d-flex justify-content-center">
            <div id="${gauge}Gauge" class="gauge"></div>
        </div>
    #if $count % 2 == 1 or $count == ($size - 1)
    </div>
    #end if
    #set $count = $count + 1
    #end for
    #end if
    #if $has_wind_radar
    <div class="row">
        <div class="col-12 text-center">
            <h2 class="currentConditions">$gettext("Wind radar")</h2>
        </div>
        <div class="col-12 d-flex justify-content-center">
            <div id="windRadarChart" class="windRadarChart"></div>
        </div>
    </div>
    #end if
    #if $has_station_info
    <!-- Station info -->
    <div class="row mx-1">
        #set $station_info_items = $to_list($StationInfo.get('station_info_items', ['location', 'sunRiseSet', 'moonphase', 'rain', 'snowdepth', 'uptime']))
        #for $station_info_item in $station_info_items
        #include $station_info_item + ".html.inc"
        #end for
    </div>
    #end if
</div>
#else
#set global $global_main_panel_classes = 'col-12 mt-1'
#end if
