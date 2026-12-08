# MQTT (live data)

Without MQTT, the pages update once per archive interval: the browser reloads the data that WeeWX writes
with every report run. With MQTT, the browser subscribes directly to a broker and moves the gauge needles
and extends the Live charts with every message, typically every few seconds.

```
station → WeeWX → weewx-mqtt → broker ⇄ (websocket) ⇄ browser
```

Three parts are involved:

1. a **publisher** that sends the loop data to a broker (usually the WeeWX extension *weewx-mqtt*),
2. a **broker** that accepts websocket connections,
3. the **skin configuration**: which broker and topics the browser subscribes to.

## Publisher: weewx-mqtt

Install [weewx-mqtt](https://github.com/weewx/weewx/wiki/mqtt) and let it publish the loop packets as one
JSON message per packet:

```ini
[StdRESTful]
    [[MQTT]]
        server_url = mqtt://user:password@broker.example.com:1883/
        topic = weather
        binding = loop
        aggregation = aggregate
```

- `binding = loop` sends every loop packet (not only archive records). That is what makes the pages "live".
- `aggregation = aggregate` publishes all values of a packet as one JSON object on the topic
  `weather/loop`. The skin reads this format directly.

A message looks like this:

```json
{"dateTime": "1733400000.0", "outTemp_C": "4.2", "outHumidity": "81.0", "windSpeed_kph": "12.6", "windDir": "245.0"}
```

The keys are `<observation>_<unit label>`, or just `<observation>` for units without label (e.g. percent,
degrees). The skin detects these keys automatically, see [Payload keys](#payload-keys).

## Broker

The browser can only talk to the broker over **websockets**. Plain MQTT on port 1883 does not work in a
browser. Example for Mosquitto:

```
listener 1883
listener 9001
protocol websockets
```

If your web pages are served over **https**, the browser only allows encrypted websockets (`wss://`).
Use a broker with TLS on the websocket listener, or put the websocket port behind a reverse proxy that
handles TLS.

## Skin configuration

The broker connections are configured in `[JSONGenerator][[MQTT]][[[connections]]]`. Put them into
`[[Defaults]]` so all reports (languages) use them:

```ini
[StdReport]
    [[Defaults]]
        [[[JSONGenerator]]]
            [[[[MQTT]]]]
                [[[[[connections]]]]]
                    [[[[[[my_broker]]]]]]
                        broker_connection = wss://broker.example.com:8884/mqtt
                        [[[[[[[topics]]]]]]]
                            [[[[[[[[weather/loop]]]]]]]]
                                type = JSON
```

Each connection has a freely chosen name (`my_broker`). You can configure several connections; each one
opens its own connection in the browser.

### Connection options

| Option | Default | Meaning |
|---|---|---|
| `broker_connection` | (required) | Websocket URL: `ws://host:port/path` (unencrypted) or `wss://host:port/path` (encrypted). The path depends on the broker, often `/mqtt` or empty. |
| `mqtt_username` | | User name, if the broker requires one |
| `mqtt_password` | | Password |
| `topics` | (required) | One subsection per topic to subscribe to |

> **Warning:** `mqtt_username` and `mqtt_password` are written into the data file that the browser
> loads. Everyone who can open your web site can read them. Only use credentials that are meant to be
> public, e.g. a read-only account or a token restricted by an ACL to subscribing to your weather topics.
> Never use the credentials that weewx-mqtt uses to publish.

### Topic options

| Option | Default | Meaning |
|---|---|---|
| `type` | (required) | `JSON`: the payload is a JSON object with one or more values. `plain`: the payload is a single number. |
| `payload_key` | | `plain` topics only (required there): the name of the value, see below |

Topic names are the exact names, wildcards (`+`, `#`) are not supported.

### Plain topics

A `plain` topic carries just a number, e.g. a sensor that publishes `21.4` on `garden/temperature`.
`payload_key` gives the value a name, as if it were a key of a JSON message. Use the weewx-mqtt naming
(`<observation>_<unit label>`) so the value is assigned and converted automatically:

```ini
[[[[[[[topics]]]]]]]
    [[[[[[[[garden/temperature]]]]]]]]
        type = plain
        payload_key = outTemp_C        # °C, assigned to outTemp
    [[[[[[[[garden/humidity]]]]]]]]
        type = plain
        payload_key = outHumidity      # percent has no unit label
```

## Payload keys

Every gauge and every Live chart series shows one observation, e.g. `outTemp`. For each MQTT message the
skin looks for a value of this observation.

### Automatic detection

Normally nothing has to be configured. The skin looks for a key `<observation>_<unit label>` with these
labels:

| Label | Unit |
|---|---|
| `C`, `F` | °C, °F |
| `in` | inch |
| `mph`, `kph`, `mps` | mph, km/h, m/s |
| `Wpm2` | W/m² |
| any other | the WeeWX unit name, e.g. `outTemp_degree_C`, `barometer_mbar`, `rain_mm`, `windSpeed_knot` |

The value is converted to the unit configured for the page. If the message contains the observation in
several units (e.g. `outTemp_C` and `outTemp_F`), the key in the unit of the database is preferred. If
there is no key with a label, a key with just the observation name (`outHumidity`, `windDir`) is used; its
value is expected in the unit system of the database (`[StdConvert] target_unit`).

The gauges and the Live charts share the same data: a value received once is used by every gauge and
chart that shows this observation. The needle of a gauge always shows the last value received.

### Explicit `payload_key`

If a publisher uses other key names, set `payload_key` on the gauge or on the Live chart series. It is
the key in the JSON message, or a dotted path for nested objects:

```ini
[StdReport]
    [[Defaults]]
        [[[LiveGauges]]]
            [[[[outTemp]]]]
                payload_key = sensors.outside.temperature
```

Without `convertFunction` the value must be in the unit system of the database (`[StdConvert]
target_unit`, e.g. °C for METRIC and METRICWX, °F for US).

### `convertFunction`

If the value has a different unit, `convertFunction` converts it. It is a JavaScript function that gets
the received value and returns the value in the **display unit** of the gauge or chart (the unit
configured for the page). Always quote it, because ConfigObj treats commas as list separators:

```ini
[[[[outTemp]]]]
    payload_key = sensors.outside.temp_f
    convertFunction = "function (f) { return (f - 32) * 5 / 9; }"    # °F → °C, page shows °C
```

```ini
[[[[windSpeed]]]]
    payload_key = wind_ms
    convertFunction = "v => v * 3.6"                                 # m/s → km/h, page shows km/h
```

`convertFunction` is only used together with `payload_key`.

### One observation, one source

An observation has only one source, no matter how many gauges and charts show it. If gauges or Live
series of the same observation set different `payload_key`/`convertFunction` values, the one of the
first Live chart series wins (then the first gauge), and a warning is written to the WeeWX log and the
browser console. Set the option in one place only, or the same value everywhere.

## Timestamps

If a JSON message has a `dateTime` (Unix epoch seconds, as weewx-mqtt sends it), it is used as the time of
the values. Messages that are older than one archive interval are ignored. This drops retained or delayed
messages that would otherwise put an old value on the gauges. Messages without `dateTime` get the time of
reception.

## Examples

### Public test broker

To try MQTT without a broker of your own (anyone can read and write these topics, so use it for tests
only):

```ini
[StdReport]
    [[Defaults]]
        [[[JSONGenerator]]]
            [[[[MQTT]]]]
                [[[[[connections]]]]]
                    [[[[[[mosquitto_test]]]]]]
                        broker_connection = wss://test.mosquitto.org:8081
                        [[[[[[[topics]]]]]]]
                            [[[[[[[[my-station-xyz/loop]]]]]]]]
                                type = JSON
```

with `topic = my-station-xyz` in the weewx-mqtt configuration.

### Hosted broker with a public read token

```ini
[StdReport]
    [[Defaults]]
        [[[JSONGenerator]]]
            [[[[MQTT]]]]
                [[[[[connections]]]]]
                    [[[[[[flespi]]]]]]
                        broker_connection = wss://mqtt.flespi.io:443
                        mqtt_username = <token that may only subscribe to weather/#>
                        [[[[[[[topics]]]]]]]
                            [[[[[[[[weather/loop]]]]]]]]
                                type = JSON
```

### Two sources

The station on one broker, an additional sensor on another:

```ini
[StdReport]
    [[Defaults]]
        [[[JSONGenerator]]]
            [[[[MQTT]]]]
                [[[[[connections]]]]]
                    [[[[[[station]]]]]]
                        broker_connection = wss://broker.example.com:8884/mqtt
                        [[[[[[[topics]]]]]]]
                            [[[[[[[[weather/loop]]]]]]]]
                                type = JSON
                    [[[[[[garden]]]]]]
                        broker_connection = ws://192.168.1.20:9001
                        [[[[[[[topics]]]]]]]
                            [[[[[[[[garden/soil]]]]]]]]
                                type = plain
                                payload_key = soilTemp1_C
```

A gauge or Live series for `soilTemp1` then gets its values from `garden/soil`.

## Troubleshooting

Open the browser's developer console (F12) on the Live page. Connection errors and configuration warnings
are shown there.

| Symptom | Cause |
|---|---|
| No connection, page is https | `ws://` is blocked on https pages, use `wss://` |
| No connection | Wrong port or path, or the broker has no websocket listener |
| "Not authorized" | Wrong or missing `mqtt_username`/`mqtt_password`, or the ACL does not allow subscribing |
| Connected, but nothing moves | Topic name does not match exactly; `type` missing; weewx-mqtt not configured with `binding = loop` |
| Some gauges move, others do not | The key is not in the message, or has an unexpected name: set `payload_key` |
| Values are wrong by a factor | Value has another unit than expected: use a key with unit label, or `convertFunction` |
| Values arrive but are ignored | `dateTime` in the message is older than one archive interval (clock of the WeeWX host wrong?) |
| "Configuration error: No topics defined" in the console | The connection has no `topics` section (check the bracket depth) |
| Warning "different MQTT sources" in the log | See [One observation, one source](#one-observation-one-source) |

Gauges and Live charts are configured in [Gauges](gauges.md) and [Charts](charts.md).
