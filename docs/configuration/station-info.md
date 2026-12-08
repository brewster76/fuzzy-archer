# Station info and images

The station info panel is shown next to the gauges on the main page. It lists location, sun and moon times,
rain totals, snow depth and uptimes, and can show an image carousel (radar, satellite, webcam).

To hide the panel on a page, see [Navigation](navigation.md#hiding-gauges-and-station-info-on-a-page).

## Choosing the items

```ini
[StdReport]
    [[Defaults]]
        [[[StationInfo]]]
            station_info_items = images, location, sunRiseSet, moonphase, rain, uptime
```

| Item | Shows |
|---|---|
| `location` | Latitude, longitude and altitude |
| `sunRiseSet` | Sunrise and sunset |
| `moonphase` | Moon phase, moonrise and moonset |
| `rain` | Rain today/24 h, this week/72 h, this month/30 days, this rain year/365 days |
| `snowdepth` | Current snow depth (`snowDepth`) |
| `uptime` | Station and server uptime |
| `images` | The image carousel, see below |
| `customStationInfo` | Your own content, see below |

Default: `location, sunRiseSet, moonphase, rain, snowdepth, uptime`. Each item is a template
`<item>.html.inc`, and the order of the list is the order on the page. Rows without a value (e.g. snow depth
on a station without a snow sensor) are hidden automatically. The values are refreshed with every report run.

## Custom content

Create the file `skins/Bootstrap/customStationInfo.html.inc` and add `customStationInfo` to the list. The file
is a Cheetah template, so all WeeWX tags are available. Use the same layout as the built-in items:

```html
<div class="row $global_station_info_classes">
    <div class="col-2">
        <i class="bi-thermometer-half fs-4" title="$Labels.Generic.inTemp"></i>
    </div>
    <div class="col-10">
        <div class="text-nowrap">$current.inTemp</div>
    </div>
</div>
```

Icons are [Bootstrap Icons](https://icons.getbootstrap.com/). This file is the one exception to the
"weewx.conf only" rule. Keep a copy, because a skin update may overwrite the skin directory.

## Images

The `images` item shows a [Bootstrap carousel](https://getbootstrap.com/docs/5.3/components/carousel/) with
the images listed in `[StationInfo] [[Images]]`.

### Carousel options

| Option | Default | Meaning |
|---|---|---|
| `image_items` | `globalweather, sunspots, moonphaseimage` | Images and their order |
| `carouselStyle` | `light` | `dark` for dark controls (better on bright images) |
| `carouselNextPrevButtons` | `true` | Previous/next buttons |
| `carouselCaptions` | `true` | Caption heading and text over the image (not on small screens) |
| `carouselIndicators` | `true` | The small bars at the bottom |

### Image options

| Option | Default | Meaning |
|---|---|---|
| `imageUrl` | (required) | URL of the image shown in the carousel. Relative URLs are relative to the report's pages. |
| `imageLink` | `imageUrl` | Target of a click. Required for a video lightbox. |
| `imageCaptionHeading` | | Caption heading. Also used as alternative text and lightbox title. |
| `imageCaptionText` | | Caption text |
| `imagePadding` | `0` | Padding above and below the image, e.g. `"16.5%"`. Use it to give images with different aspect ratios the same height. |
| `imageReload` | `0` | Reload the image every *n* minutes. `0` disables it. The server must send no-cache headers, because the URL is not changed. |
| `useLightbox` | `true` | `true`: a click opens the image or video in a lightbox on the page. `false`: a click follows `imageLink`. |
| `linkTarget` | `_self` | Without lightbox: `_blank` opens the link in a new tab |
| `lightboxStyle` | | `video`: the lightbox plays the video at `imageLink`. Otherwise it shows the image at `imageUrl`. |
| `lightboxVideoAspect` | `4x3` | Aspect ratio of the video: `1x1`, `4x3`, `16x9` or `21x9` |
| `lightboxSize` | `lg` | Lightbox size: `sm`, `lg` or `xl` ([modal sizes](https://getbootstrap.com/docs/5.3/components/modal/#optional-sizes)) |
| `lightboxFullScreen` | `lg-down` | Up to which screen size the lightbox is full screen: `sm-down`, `md-down`, `lg-down`, `xl-down`, `xxl-down` |

The shipped images are remote images and use `useLightbox = false`. The video lightbox loads the video with
JavaScript. A browser only allows that for files from your own server, so **for remote media use
`useLightbox = false`**, or serve the files locally (e.g. download them with a cron job, or use a local
CORS proxy).

### Examples

Images first, then the other items; a local radar image with an animation in a lightbox, followed by a
remote satellite image that opens in a new tab:

```ini
[StdReport]
    [[Defaults]]
        [[[StationInfo]]]
            station_info_items = images, location, sunRiseSet, moonphase, rain, uptime
            [[[[Images]]]]
                carouselStyle = dark
                image_items = radar, satellite
                [[[[[radar]]]]]
                    imageUrl = radar/latest.gif
                    imageLink = radar/animation.mp4
                    imageCaptionHeading = Radar
                    imageCaptionText = Click for animation
                    imageReload = 5
                    useLightbox = true
                    lightboxStyle = video
                    lightboxVideoAspect = 16x9
                    lightboxSize = xl
                [[[[[satellite]]]]]
                    imageUrl = https://www.example.com/satellite/latest.jpg
                    imageLink = https://www.example.com/satellite/
                    imageCaptionHeading = Satellite
                    imageCaptionText = Click for more
                    imagePadding = 4%
                    useLightbox = false
                    linkTarget = _blank
```

Setting `image_items` replaces the list, so the shipped images no longer appear. Their sections stay in the
configuration but are not used.

A webcam image that is enlarged in a lightbox and reloaded every minute:

```ini
[StdReport]
    [[Defaults]]
        [[[StationInfo]]]
            station_info_items = images, location, sunRiseSet, moonphase, rain, uptime
            [[[[Images]]]]
                carouselNextPrevButtons = false
                carouselIndicators = false
                carouselCaptions = false
                image_items = webcam
                [[[[[webcam]]]]]
                    imageUrl = webcam/current.jpg
                    imageCaptionHeading = Webcam
                    imageReload = 1
                    lightboxSize = xl
```

### Translating captions

Captions are not translated automatically. With several languages, put the image list into `[[Defaults]]`
and the captions into the report sections:

```ini
[StdReport]
    [[Defaults]]
        [[[StationInfo]]]
            [[[[Images]]]]
                image_items = radar
                [[[[[radar]]]]]
                    imageUrl = radar/latest.gif
                    useLightbox = false
    [[Bootstrap]]
        lang = en
        [[[StationInfo]]]
            [[[[Images]]]]
                [[[[[radar]]]]]
                    imageCaptionHeading = Radar
    [[Bootstrap-de]]
        lang = de
        [[[StationInfo]]]
            [[[[Images]]]]
                [[[[[radar]]]]]
                    imageCaptionHeading = Regenradar
```

## Troubleshooting

| Symptom | Cause |
|---|---|
| The carousel is missing | `images` is not in `station_info_items`, or `image_items` is empty |
| The lightbox stays empty | Remote video: the browser blocks it. Use `useLightbox = false` or serve the file locally. |
| The image does not refresh | `imageReload` is `0`, or the server lets the browser cache the image |
| Template error after adding an image | `imageUrl` is missing, or `image_items` names an image without a section |
| A row is missing | It has no value, e.g. no `snowDepth` in the database |
