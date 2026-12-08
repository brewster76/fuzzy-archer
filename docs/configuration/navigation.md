# Navigation and pages

The navigation bar at the top of every page is configured in `[Navigation]`. In the same section you can
hide the gauges and the station info on single pages.

## Items

```ini
[StdReport]
    [[Defaults]]
        [[[Navigation]]]
            navigation_items = index, stats, history, about
```

Default: `index, stats, history, news, about`. The example removes the News page from the navigation (see
[Removing a page](#removing-a-page)).

Each item has a section with these options:

| Option | Default | Meaning |
|---|---|---|
| `text` | (required) | Link text. It is translated, see below. |
| `href` | (required) | Link target, a page of the report or any URL |
| `icon` | `bi-file-x` | [Bootstrap Icon](https://icons.getbootstrap.com/) shown instead of the text on small screens, e.g. `bi-camera` |
| `title` | | Tooltip of the link. It is translated. |
| `show_gauges` | `true` | `false` hides the gauges and the wind radar on this page |
| `show_station_info` | `true` | `false` hides the station info on this page |
| `navigation_items` | | Turns the item into a drop-down menu, see [Submenus](#submenus) |

### The current page

An item is highlighted as the current page when **its name is part of the page's file name**. The item
`stats` matches `stats.html`, and `index` matches `index.html`. Therefore name an item like its page without
`.html`. An item `a` would match every page whose file name contains an "a".

### Translated texts

`text` and `title` are looked up in `[Texts]` of the language file. The shipped texts ("The Weather", "Stats",
"History", "News", "About") are already translated. For your own items, either write the text in the report's
language or add a translation:

```ini
[StdReport]
    [[Defaults]]
        [[[Navigation]]]
            navigation_items = index, stats, history, webcam, about
            [[[[webcam]]]]
                text = Webcam
                href = webcam.html
                icon = bi-camera
    [[Bootstrap-de]]
        lang = de
        [[[Texts]]]
            Webcam = Kamera
```

A text without translation is shown as it is.

## Submenus

An item with its own `navigation_items` becomes a drop-down menu. Its entries are subsections with `text`,
`href` and optional `title`. The `href` of the parent item is not used.

```ini
[StdReport]
    [[Defaults]]
        [[[Navigation]]]
            navigation_items = index, stats, history, more
            [[[[more]]]]
                text = More
                href = "#"
                icon = bi-three-dots
                navigation_items = news, about, wunderground
                [[[[[news]]]]]
                    text = News
                    href = news.html
                [[[[[about]]]]]
                    text = About
                    href = about.html
                [[[[[wunderground]]]]]
                    text = Weather Underground
                    href = https://www.wunderground.com/dashboard/pws/IXXXXXX
```

`href = "#"` must be quoted, otherwise it starts a comment.

## Hiding gauges and station info on a page

By default every page shows the gauges (with the wind radar) and the station info on the left. Set
`show_gauges = false` and/or `show_station_info = false` on the navigation item of a page to hide them there.
If both are hidden, the main content uses the full width.

```ini
[StdReport]
    [[Defaults]]
        [[[Navigation]]]
            [[[[history]]]]
                show_gauges = false
                show_station_info = false
            [[[[stats]]]]
                show_gauges = false
```

The setting is found with the same name matching as the [current page](#the-current-page). A page that has
no navigation item always shows both.

To remove the gauges or the station info from all pages, empty their lists instead:
`[[[LiveGauges]]] live_gauge_items = ,` or `[[[StationInfo]]] station_info_items = ,`
(see [Gauges](gauges.md) and [Station info](station-info.md)).

## Adding a page

1. Create the template, e.g. `skins/Bootstrap/webcam.html.tmpl`. Start with a copy of
   `skins/Bootstrap/news.html.tmpl` and replace the content of the main panel:

   ```html
   #errorCatcher Echo
   <!DOCTYPE html>
   <html lang="$lang">
   #include "head.html.inc"
   <body>
   #include "nav.html.inc"
   <div class="$global_main_container_classes">
       <div class="row">
           #include "livegauges.html.inc"
           <div id="${global_main_panel_id}" class="$global_main_panel_classes">
               <h2>$gettext("Webcam")</h2>
               <img src="webcam/current.jpg" class="img-fluid" alt="Webcam">
           </div>
       </div>
       #include "foot.html.inc"
   </div>
   #include "script.html.inc"
   </body>
   </html>
   ```

   Templates are part of the skin directory. Keep a copy, because a skin update may overwrite it.

2. Let WeeWX generate it and add it to the navigation:

   ```ini
   [StdReport]
       [[Defaults]]
           [[[CheetahGenerator]]]
               [[[[HTMLFiles]]]]
                   [[[[[webcam]]]]]
                       template = webcam.html.tmpl
           [[[Navigation]]]
               navigation_items = index, stats, history, webcam, news, about
               [[[[webcam]]]]
                   text = Webcam
                   href = webcam.html
                   icon = bi-camera
                   show_gauges = false
   ```

The About page of the skin shows the same as an example.

### Removing a page

Removing an item from `navigation_items` only removes the link; the page is still generated. A template
listed in the skin's `[CheetahGenerator]` cannot be removed from weewx.conf, because WeeWX merges sections but
never deletes entries. The unlinked page does no harm.

## Language switcher

`[[[TranslationLinks]]]` adds a language menu to the right of the navigation bar. Each entry is
`label = URL of the report`. The current file name is appended, so a visitor stays on the same page. See
[Fundamentals, Multiple languages](fundamentals.md#multiple-languages).

## Station name and link

The name on the left is `[Station] location` from weewx.conf. It links to `[Station] station_url`, or to
`[Extras] location_href` if set (see [Fundamentals, Extras](fundamentals.md#extras)).
