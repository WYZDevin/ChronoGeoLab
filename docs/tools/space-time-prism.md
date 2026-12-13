# Space-Time Prism

Prism Explorer uses **Network + Hull** to find the portions of a directed road network that a person can visit between two timed anchors. A translucent 3D hull connects the reachable roads across time.

## Build a prism

1. Open **Prism Explorer** on the map, or select two timed trajectory points and click **Build Space-Time Prism**. Untimed picks need a local date and time. The earlier point becomes A. Both anchors must lie inside the active research area, and the interval must be positive and at most 120 minutes.
2. Select a **Travel mode**. Walking and cycling use their road profiles. Driving respects supported access restrictions, one-way streets and speed limits. Transit approximates road travel at 30 km/h before adjustment. **Custom** accepts a uniform speed from 1 to 120 km/h.
3. Use the default OpenStreetMap network or upload a WGS84 GeoJSON FeatureCollection of LineStrings or MultiLineStrings. Streets must share vertices at junctions. Geometry-only lines allow travel in both directions. OpenStreetMap downloads reuse cached geographic coverage and fetch missing areas.
4. Set **Min. activity (min)** to the minimum stay required at a location. Zero includes pass-through locations. Choose 2–30 **Time slices** (default 15), then click **Start Building**.

Both anchors snap to their nearest usable roads at zero time cost. The result reports each snap distance in metres. The full date, local time and time zone appear below each anchor label. Clear either anchor to replace it, or use **Edit parameters** and **Rebuild Prism** to run a different scenario.

For profile speeds, **Speed adjustment** defaults to free flow. **Manual factor** scales speeds by 0.25–1.50. **Auto** uses GPS fixes for the selected person and time interval when available. Its fallback uses a time-of-day estimate for motorized travel and the base profile speed for walking and cycling.

The default road-extent limits are 1,500 km² for walking or custom speed, 4,000 km² for cycling, 15,000 km² for transit and 25,000 km² for driving. A smaller research area can reduce the download extent.

## Read the map

- **Reachable network · PNA** shows the road fragments where the required stay fits. Hover over a road to inspect **First** and **Last**, the endpoints in geometry order. At each endpoint, **Earliest arrival** is the first time it can be reached from A. **Latest departure** is the last time a traveler can leave and still reach B. **Available activity** is the difference in seconds, shown to two decimal places.
- **3D convex hull** wraps the road slices. It may span a river or the interior of a block. Use the ground network or **Reachable roads (3D)** to identify individual reachable streets. Collinear networks show road time windows and a stationary trip can produce a point.
- **Display** offers a continuous view, stacked slices or a **Single slice** with a slider and playback. **Focused 3D view** lets you adjust the vertical scale. The first and last slice correspond to the snapped anchors.
- **Road detail** applies to driving and transit. **Automatic** and **Main roads** simplify dense views. **All roads (slower)** displays every feasible fragment.

## Export the result

Click **Export prism GeoJSON** in the result panel. The file contains both snapped anchors and their input coordinates, every reachable road fragment, the sampled slices, settings, summary and warnings. Each road has earliest arrival, latest departure and available dwell seconds at both ends (`dwell_start_sec` and `dwell_end_sec`). Display filters only affect the map. The hull is a visual overlay.

See the [algorithm](/tools/space-time-prism-algorithm) and [API field reference](/reference/api#space-time-prism).

## Compute a prism directly in Python

Use `compute_stp` to run the same network solver in your Python process.
It needs the backend package and its dependencies, but no running server,
browser, API key or saved workspace. From the repository root, run the
included offline example with Python 3.12 or newer.

```sh
uv run --project app/back-end python python/examples/compute_stp.py
```

For a notebook or another project, install the backend into that environment
with `python -m pip install ./app/back-end` from the repository root.
The example below also uses the repository root as its working directory.

```python
from app.tools.space_time_prism import compute_stp

prism = compute_stp(
    start={"lng": -79.380, "lat": 43.65, "timestamp": "2025-01-01T10:00Z"},
    end={"lng": -79.379, "lat": 43.65, "timestamp": "2025-01-01T10:08Z"},
    roads="python/examples/roads.geojson",
    speed_mode="walking",
    min_activity_minutes=2,
    time_slices=7,
)
print(prism.summary["max_activity_sec"])  # about 421.92 seconds
middle = prism.slices.loc[prism.slices["_slice"] == 3]
```

Use ISO timestamps or Unix milliseconds. Pass `roads` as a local GeoJSON path,
a WGS84 FeatureCollection dictionary or a GeoDataFrame with a CRS. To allow
OpenStreetMap downloads, omit `roads` and pass `use_osm=True`. Choose a travel
profile with `speed_mode` or use `speed_mode="custom"` with `custom_speed` in km/h.
For automatic speed adjustment, pass `speed_adjustment="auto"`, a `gps`
GeoDataFrame for one trip and its `time_field`. The optional `research_area`
accepts a WGS84 polygon Feature or FeatureCollection.

| Result | Contents |
| --- | --- |
| `prism.network` | One WGS84 row per reachable road fragment, with earliest arrival, latest departure and dwell seconds at both ends. Times start at the earlier anchor. A stationary trip can yield a single point. |
| `prism.anchors` | Snapped start and end points in time order, with original coordinates and timestamps. |
| `prism.slices` | WGS84 sections generated on first access. Group by zero-based `_slice` because a single instant can have both lines and isolated points. Each row includes `elapsed_sec` and `_timestamp` in Unix milliseconds. |
| `prism.summary`, `prism.warnings` | The time budget, fastest trip, maximum activity, reachable road length, snap distances and calculation notices. |

Changing `time_slices` changes the sampling instants. The continuous road
windows stay the same. The 3D hull belongs to the browser visualization.
For saved runs and interactive maps, use [the Python client](../guide/python-mcp.md).

## Compute the potential network area in Python

`compute_pna` returns the portions of the road network where a traveler can
arrive from the earlier anchor, stay for at least `min_activity_minutes` and
still reach the later anchor on time. The result is a WGS84 GeoDataFrame
with the same rows as `compute_stp(...).network`. It uses continuous time
windows, so it takes no `time_slices` argument.

Use the backend installation above or run the offline example from the repository root.

```sh
uv run --project app/back-end python python/examples/compute_pna.py
```

```python
from app.tools.space_time_prism import compute_pna

pna = compute_pna(
    start={"lng": -79.380, "lat": 43.65, "timestamp": "2025-01-01T10:00Z"},
    end={"lng": -79.379, "lat": 43.65, "timestamp": "2025-01-01T10:08Z"},
    roads="python/examples/roads.geojson",
    speed_mode="walking",
    min_activity_minutes=2,
)
print(pna.attrs["summary"]["network_length_m"])  # about 383.49 m
pna.to_file("pna.geojson", driver="GeoJSON", index=False)
```

Each row contains a reachable road fragment and its `edge_id`. A stationary
trip can yield a single point. The `start` and `end` suffixes follow geometry
order. For example, `earliest_start_sec` and `latest_start_sec` measure arrival
and departure at the first vertex in seconds from the earlier anchor.
Their difference is `dwell_start_sec`. The GeoJSON export preserves these
columns. Read the trip metrics and notices separately from
`pna.attrs["summary"]` and `pna.attrs["warnings"]`.
