# Backend API

The Flask analysis backend exposes a small REST API. It is required by every
analysis tool in the current release. All endpoints are prefixed with `/api/v1`
and default to `http://localhost:8000`.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/v1/health` | Health check. The frontend polls this to enable backend mode. |
| `GET` | `/api/v1/tools` | List registered tools with their execution policy. |
| `POST` | `/api/v1/tools/{toolId}/execute` | Run a tool and return GeoJSON outputs. |
| `GET` | `/api/v1/assistant/capabilities` | Read the optional model configuration and destination ID. |
| `POST` | `/api/v1/assistant/plan` | Propose GIS tool settings for review. |

### Calling analyses from AI clients

For Python and Jupyter, or to let an AI client analyze local files and make maps by
dataset ID, use the [Python SDK and local MCP tools](../guide/python-mcp.md).

### `GET /api/v1/health`

```json
{ "status": "healthy", "version": "1.0.1" }
```

### `GET /api/v1/tools`

```json
{
  "tools": [
    {
      "id": "space-time-cube",
      "name": "Space-Time Cube",
      "description": "Visualize spatio-temporal data as 3D cubes…",
      "version": "1.0.0",
      "executionPolicy": "backend_only"
    }
  ]
}
```

### `POST /api/v1/tools/{toolId}/execute`

**Request body:**

```json
{
  "toolId": "space-time-cube",
  "data": { "type": "FeatureCollection", "features": [ /* … */ ] },
  "attributes": { "time": "date_logged" },
  "options": { "timeSlices": 10, "envField": "env_exposure" },
  "sourceDatasetIds": ["dataset-1"]
}
```

**Success response:**

```json
{
  "success": true,
  "toolId": "space-time-cube",
  "outputs": [
    { "type": "FeatureCollection", "features": [ /* … */ ] }
  ],
  "metadata": {
    "executionTime": 1500,
    "featureCount": 142,
    "timestamp": "2026-01-15T12:00:00Z"
  },
  "runMeta": {
    "toolName": "Space-Time Cube",
    "toolVersion": "1.0.0",
    "runAt": 1736937000000,
    "sourceDatasetIds": ["dataset-1"],
    "params": { "timeSlices": 10 },
    "summary": {
      "inputCount": 100,
      "outputCount": 142,
      "bbox": [-79.7, 43.5, -79.6, 43.6]
    },
    "warnings": []
  }
}
```

`outputs` is an **array** of `FeatureCollection`s — many tools return more than
one layer (e.g. the Space-Time Cube returns cubes *and* an exposure trajectory).

For `time-geography` stay detection, set `visualizeStay` to `true`.
`timeWindow` is the maximum allowed interval between consecutive fixes, in
milliseconds (default `900000`). `minStayMinutes` is the minimum duration of a
stay, in minutes (default `5`). Each retained episode produces one stay point.
Its `_stay_start_ms` and `_stay_end_ms` use original Unix milliseconds, while
`_timestamp` is the midpoint on the display timeline.

An empty `stayField` selects the [Trackintel sliding window](/tools/trajectory-3d-algorithm#gps-sliding-window).
The first fix at least `stayDistanceThreshold` meters (default `100`) from the
window origin sets `_stay_end_ms`. The center and `_stay_point_count` exclude
this departure fix. Duplicate GPS observations are ignored for detection and
reported in `runMeta.warnings`. A gap above `timeWindow` discards the pending
window. Set `includeLastStay` to `true` (default `false`) to retain a qualifying
final window per user through the last fix. With a valid label column, stays
end at the last consecutive matching fix and both GPS options are ignored.

For trajectory points and stay markers, `_original_timestamp_ms` records the
original Unix time or original interval midpoint. `_timestamp` continues to
drive the display timeline. When `alignUserTime` aligns multiple users,
`_elapsed_ms` is measured from midnight UTC on each user's first recorded day.

An explicit anchor pair for `space-time-prism` is limited to 120 minutes. In
`gps-road-network` mode, any `totalBudgetMinutes` override has the same maximum.
The backend returns HTTP `400` with empty `outputs` if the time or road extent
exceeds its limit. The road extent limit uses the travel mode or a positive,
finite `maxAnalysisAreaKm2` override. Interactive requests that infer several
anchor pairs from a trajectory skip each overlong window and report the count
in `runMeta.warnings`.

### Space-Time Cube

`POST /api/v1/tools/space-time-cube/execute` accepts a trajectory with
`attributes.time`. Times without an offset use UTC. Each numeric timestamp
(including numeric strings) is interpreted as Unix seconds below `1e12` in
absolute value and milliseconds otherwise.

For point-based exposure, supply a numeric property on trajectory points and
name it in `options.envField`. The web app performs the grid join locally and
sends `env_exposure` as that field. A missing requested field or an exposure
field with no finite readings returns HTTP 400. Partial coverage adds a
warning in `runMeta.warnings`. Cells without readings have `env_value: null`.

The first output contains occupied cells. Each cell includes a zero-based
`time_slice_index`, the actual `time_slice_count` including empty intervals
before research-area filtering, and the display interval in `time_range`.
Subsequent outputs contain 3D path segments when available and a flat grid
when `groundProjection` is enabled.

#### Presence and trajectory quality

The default `cubeMeasure` is `point_count`, including the existing optional
exposure join. To estimate presence, use options like these.

```json
{
  "cubeMeasure": "person_minutes",
  "userIdField": "user_id",
  "gapHandling": "strict",
  "maxGapMinutes": 15,
  "observationStart": "2026-06-15T05:00:00Z",
  "observationEnd": "2026-06-16T05:00:00Z",
  "timeSlices": 24,
  "groundProjection": true
}
```

- Both `person_minutes` and `unique_individuals` emit `count`, `person_minutes`,
  `unique_individuals` and `cube_measure` on stack and ground polygons. Count
  people with positive time once per output cell. Path features include
  `time_value`, `end_time` and `duration_seconds`.
- Supply `userIdField` or explicitly set `singlePerson: true`. Optional
  `trackIdField` splits each person's sessions. Missing IDs, unpaired or
  reversed observation bounds, a nonpositive limit, `alignUserTime: true`
  or an exposure field return HTTP 400 for presence analysis.
- A shared observation window is optional. Both bounds use ISO timestamps
  with UTC assumed for unzoned values. Include the start and exclude the end.
  Test each original interval before clipping. The default `strict` policy
  skips gaps longer than `maxGapMinutes` (default 15). The `linear` policy
  estimates those intervals and reports their duration separately.
- Add `qualityPreview: true` to return a single empty layer and a null bbox
  with the pre-clip report. This skips grid and map generation. In a full
  run, `researchArea` clips paths before allocating time. The report also
  gives `inAreaSeconds` and the effective `grid` origin, degree steps and
  Unix-second slice edges.

`runMeta.trajectoryQuality` contains `gapHandling`, `maxGapMinutes`,
`total` and `people`. Both the pooled and individual summaries include
`strictSeconds` at the selected gap limit and `qualityIndex` on a scale
from 0 to 100. The index equals `100 × strictSeconds / denominator`,
rounded to two decimals. Use `plannedSeconds` if supplied, otherwise
`spanSeconds`. A zero denominator returns null. Pool seconds before
division. Linear interpolation and spatial clipping do not change the index.

Each summary also includes `rows`, `duplicates`, `conflicts`,
`invalidTimes`, `invalidPositions`, `outOfOrder`, `longestIntervalSeconds`,
`spanSeconds`, `plannedSeconds` (null without a schedule), `retainedSeconds`,
`gapSeconds`, `interpolatedGapSeconds`, `breakSeconds`, `overlapSeconds` and
`outsideSpanSeconds`. Each strict comparison in `scenarios` includes its
limit in `minutes`, retained `seconds` and `excludedIntervals`. Person rows
add `person` and a chronological `timeline` of Unix-second `start`, `end`
and `status`. Adjacent periods with the same status are merged.
Divide retained seconds by span or planned seconds only for positive
denominators. See the [presence algorithm](/tools/space-time-cube-algorithm#presence-measures).

#### Dynamic environmental exposure

Use the same trajectory, person identity, gap, area and window settings as
presence analysis. Supply these options in the first request to
`POST /api/v1/tools/space-time-cube/execute`. Here `envField` names a
numeric indicator in the local environmental grid. The example threshold
is optional. Omit it to skip threshold statistics.

```json
{
  "cubeMeasure": "dynamic_exposure",
  "userIdField": "user_id",
  "envField": "pm25_ug_m3",
  "exposureUnit": "auto",
  "exposureThreshold": 15,
  "maxMatchMeters": 2000,
  "sampleStepSeconds": 60,
  "sampleSpacingMeters": 100
}
```

1. Omit `exposureSamples`. The response contains one empty layer and
   `runMeta.exposurePlan` with `planId`, `maxMatchMeters` and ordered
   `points` of the form `[longitude, latitude, unixSeconds]`. An empty
   reconstructed path or more than 250,000 samples returns HTTP 400.
   Use `qualityPreview: true` separately for a trajectory-only preview.
2. Match the nearest valid point within the radius at each sample's UTC
   hour. Repeat the request with a top-level `exposureSamples` object.
   Copy the returned `planId` and provide `values` in the exact sample
   order. Each entry is a finite number (including zero), `null` for a
   missing hour, `"invalid_value"` for an hour without valid readings
   or `"too_far"` for a match beyond the radius. The server rebuilds
   the plan. A mismatched ID or length returns HTTP 400.

The final response includes `runMeta.trajectoryQuality` and
`runMeta.dynamicExposure`. The latter records `indicator`, `unit`,
`threshold`, `averaging` (`time` or `energy`), `sampleCount`, gap and
window settings, the three match and sampling limits, pooled `total`
and `people` rows keyed by `person`. Both summary levels contain
`durationSeconds` (reconstructed inside the area), `matchedSeconds`,
`coverage` (fraction), `mean`, `integral` (indicator-hours),
`aboveThresholdSeconds`, `missingTimeSeconds`, `invalidValueSeconds`
and `tooFarSeconds`. With an observation window, `plannedSeconds` and
`matchedShareOfPlan` give total scheduled time and the fraction with
matched in-area exposure. Both are null without a schedule.
Without matches the mean, integral and threshold
duration are null. A positive duration with zero matches has zero coverage.
The threshold test is strict and a missing threshold gives null. Sound
levels use energy averaging and have no scalar integral.

Stack and ground cells carry the [dynamic exposure fields](/tools/space-time-cube-algorithm#_9-output)
alongside presence measures. Path segments carry `env_exposure`, `env_unit`
and `color_rgba`. See the [sampling and aggregation rules](/tools/space-time-cube-algorithm#dynamic-environmental-exposure).

### Space-Time Prism models

For `POST /api/v1/tools/space-time-prism/execute`, set `options.prismMode`
to `classic`, `network-based` or `network-hull`. All three require `_anchorA` and `_anchorB` with
`lng`, `lat` and `timestamp` (numeric epoch milliseconds or an ISO date-time).
Optional `alt` is the trajectory's display height. The earlier point becomes A.
The Explorer opens on Classic. `gps-road-network` still selects Original,
and omitting `prismMode` keeps the prior API behavior.

```json
{
  "data": { "type": "FeatureCollection", "features": [] },
  "options": {
    "prismMode": "classic",
    "_anchorA": { "lng": -79.3801, "lat": 43.6521, "timestamp": 1700000000000 },
    "_anchorB": { "lng": -79.3784, "lat": 43.652, "timestamp": 1700000480000 },
    "speedMode": "walking", "minActivityMinutes": 0, "timeSlices": 15
  }
}
```

All three use `speedMode` (walking, cycling, transit, driving, custom), `customSpeed`
(1–120 km/h), `minActivityMinutes` (default 0) and `timeSlices` (2–30, default
15). Invalid or infeasible pairs return HTTP 400. Both network modes accept
`roadNetworkData` as WGS84 GeoJSON lines or download OSM roads. Supported
properties include `highway`, `oneway`, `oneway:foot`, `oneway:bicycle`,
`junction`, `access`, `vehicle`, `motor_vehicle`, `bus`, `bicycle`, `foot`,
`maxspeed`, `maxspeed:forward` and `maxspeed:backward`. Use `speedAdjustment`
(off, auto or manual) and `speedFactor` for profile speeds. Auto can use timed
Point features in `data` with `attributes.time` naming the timestamp field.

Each output is a GeoJSON FeatureCollection, identified by `_dataset_type`.

| Model | Output | Properties and geometry |
|---|---|---|
| Classic | `classic-ppa` | Polygon, LineString or Point with analytic `area_m2` and one `[earliest, latest]` pair in `windows_sec` per boundary coordinate, including the closing vertex. |
| Classic | `classic-slices` | Horizontal cuts with `_slice`, `elapsed_sec` and `_timestamp`, including both anchor points. |
| Classic | `classic-cones` | Reference base rings tagged with `direction` equal to `forward` or `backward`. |
| Network-based, Network + Hull | `network-pna` | Batches of two-coordinate MultiLineString members with parallel `windows_sec` entries `[earliest0, latest0, earliest1, latest1, edge_id]`. Only Network-based uses negative IDs −1 and −2 for A and B access. A stationary solution can be a Point with `[[0,T]]`. |
| All three | `prism-anchors` | Two timed Points with `anchor_role`, `anchor_label`, `z`, `_timestamp`, `prism_model`, `total_budget_sec`, `shortest_path_sec`, `min_activity_sec`, `max_activity_sec`, `time_slices` and `speed_mode`. Classic adds `speed_kmh`. Both network modes add `speed_factor`, `network_length_m`, `snap_a_m`, `snap_b_m` and `access_sec`. |

Each `network-pna` MultiLineString also carries a `road_tiers` array aligned
with its members and `windows_sec`. Tier 0 denotes anchor access, 1 motorway
or trunk, 2 primary, 3 secondary, 4 tertiary or unknown, 5 residential,
living street or unclassified, and 6 service or track. Ramps inherit the parent
road tier. The viewer accepts older responses without this optional metadata.
Tiers drive display filtering only. All feasible intervals remain in the response.

With `network-hull`, anchor geometries are snapped to the roads. Each anchor
retains its original coordinates in `input_lng` and `input_lat`. The snap
distances are reported in metres and `access_sec` is zero. The viewer builds
the 3D shell locally and excludes it from the GeoJSON export.

All time windows use seconds from A. The Explorer derives network cuts from
these intervals. Its GeoJSON export expands them into individual lines with
endpoint arrival, departure and dwell seconds, adds `network-slices` for each
sample time and omits reference cones. One time can include both lines
and isolated points. Exported anchors have 2D coordinates with time and
display height in their attributes. The collection also carries `settings`, `summary` and
`warnings`. See the [algorithm](/tools/space-time-prism-algorithm).

### `GET /api/v1/assistant/capabilities`

Without a query this endpoint describes the server-managed connection. Use `provider=openrouter` to discover support for a personal key. Each mode returns `{"version":1,"enabled":false}` if model planning is unavailable. When enabled the response adds `provider` (host), `model`, `requiresToken`, `availableTools` and `target` for the configured destination. Add `tools=multi` to advertise `time-geography`, `stkde` and `space-time-cube`. Add `prism=1` alongside `tools=multi` to include `space-time-prism`. The default list contains `time-geography`. This request does not check upstream connectivity. See [AI Assistant setup](../guide/assistant.md).

For personal key discovery, a disabled response can include `reason`. The value `disabled` means the server has turned off model access. The value `access_token_required` means the request came from outside loopback and the server has no assistant access token configured.

### `POST /api/v1/assistant/plan`

Send JSON with `X-Assistant-Target` set to the reviewed capabilities target and, when required, `Authorization: Bearer <assistant access token>`. The token is separate from the model service key. The endpoint proposes a plan and never runs a GIS tool. Assistant routes check browser origins separately from general CORS.

For a personal OpenRouter request, set `X-Assistant-Target: openrouter:<provider/model>` to the approved model ID and `X-OpenRouter-Key` to the personal key. Use the same JSON body and optional assistant access token as in server mode. The GIS backend validates the key format and model ID, then forwards the key as a bearer credential only to `https://openrouter.ai/api/v1/chat/completions`. Never put a credential in the URL or request body. The server rejects personal keys paired with a managed target and never substitutes server credentials for a missing personal key. Managed targets remain opaque, binding the configured provider and model.

```json
{
  "version": 1,
  "requestId": "ask-1",
  "question": "Draw trajectories with stays of at least 10 minutes",
  "availableTools": ["time-geography"],
  "datasets": [{
    "ref": "d1",
    "fields": [
      {"ref":"f1","kind":"datetime","role":"time"},
      {"ref":"f2","kind":"category","role":"trajectory_id"}
    ]
  }],
  "previous": null
}
```

For trajectory and grid requests, send one dataset and 1–128 unique field aliases (`f1` through `f999`). Field roles are `time`, `trajectory_id`, `stay_label` or `other`. Kinds are `datetime`, `number`, `category` or `unknown`. The optional `previous` field holds the last confirmed action in this same context. Unknown properties and raw data are rejected. Question length is 1–2,000 characters. The body limit is 64 KiB.

```json
{
  "version": 1,
  "requestId": "ask-1",
  "kind": "plan",
  "action": {
    "name": "run_tool",
    "toolId": "time-geography",
    "datasetRef": "d1",
    "attributes": {"time":"f1"},
    "options": {
      "showAxes": true, "show2D": false, "timeBreaks": "auto",
      "userIdField": "f2", "alignUserTime": false,
      "visualizeStay": true, "stayField": "",
      "stayDistanceThreshold": 100, "includeLastStay": false,
      "timeWindow": 0.25, "minStayMinutes": 10
    }
  }
}
```

A blank `attributes.time` requires local field selection before execution. Optional grouping and stay label fields may be blank. In the plan, `timeWindow` is in **hours** and `minStayMinutes` is in **minutes**. The browser resolves aliases and converts the gap to **milliseconds** only when submitting a separately confirmed GIS request. `clarify` and `unsupported` responses replace `action` with a plain-text `message`. All success responses echo `version` and `requestId`.

The planning request lists which advertised tools the client can run in `availableTools`. The model selects one of those tools. Grid plans (`stkde` and `space-time-cube`) use `cellSizeMeters` (0 for automatic), `timeSlices` (1–240), `timeSliceMethod` (`equal_interval`, `equal_count` or `fixed_duration`), `sliceDurationHours`, and `groundProjection` alongside the common grouping and display settings. The browser maps `timeSlices` to `nTimeSlices` for STKDE execution. It submits uploaded rows only to the separate GIS execution endpoint.

Cube plans may also specify `cubeMeasure` (`point_count`, `person_minutes`, `unique_individuals` or `dynamic_exposure`), `gapHandling`, `maxGapMinutes`, `exposureThreshold` and `maxMatchMeters`. Path measures use actual time. The planner cannot supply `envDataset`, `envField` or single-person confirmation. The browser binds these during review and matches environmental samples locally.

When `availableTools` contains only `space-time-prism`, `datasets` can be `[]`. A prism action contains `name`, `toolId` and `options`. The options are `speedMode`, `customSpeed` (1–120 km/h), `timeSlices` (2–30), `minActivityMinutes` (0–120), `speedAdjustment`, and `speedFactor` (0.25–1.50). The client supplies local anchors and any road data separately to the GIS execution endpoint after review.

Assistant errors contain `code`, `message`, `retryable` and `requestId` (empty before validation). Status codes are 403 for origin, access or destination mismatch, 413 for missing or excessive content length, 422 for invalid input, 429 for request limits, 502 for upstream failures or invalid tool calls, 503 when disabled and 504 on timeout. OpenRouter failures use `openrouter_error` with sanitized messages. They can also return 400 for unsupported parameters, 401 for a rejected key, 402 for insufficient credit, 403 for a provider policy restriction and 404 for a missing compatible endpoint. Responses use `Cache-Control: no-store`.

## Tool execution errors

Failures return HTTP `400`/`404` with a consistent shape:

```json
{
  "success": false,
  "toolId": "space-time-cube",
  "error": "Human-readable error message",
  "outputs": [],
  "metadata": { "executionTime": 50, "featureCount": 0, "timestamp": "…" }
}
```

- Unknown tool → `404`, `"Unknown tool: <id>"`.
- Execution error → `400` with the exception message in `error`.
- `outputs` is always `[]` on failure, and `metadata.executionTime` is always
  present.

## CORS

The API enables CORS so the frontend (a different origin/port) can call it,
including preflight `OPTIONS` requests.

## Adding a tool (backend)

1. Create `app/tools/<name>.py` subclassing `BaseTool`; implement `id`, `name`,
   `description`, and `execute()`.
2. Register it in `app/tool_registry.py`.
3. `execute(gdf, options, attributes)` receives a `GeoDataFrame` and returns a
   `list[GeoDataFrame]`. The route handles GeoJSON conversion automatically.
