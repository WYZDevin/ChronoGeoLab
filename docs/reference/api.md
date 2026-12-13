# Backend API

The Flask analysis backend exposes a small REST API. It is required by every
analysis tool in the current release. All endpoints are prefixed with `/api/v1`
and default to `http://localhost:8000`.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/v1/health` | Health check. The frontend polls this to enable backend mode. |
| `GET` | `/api/v1/tools` | List registered tools with their execution policy. |
| `GET` | `/api/v1/openapi.json` | Discover analysis operations and their input and output schemas (OpenAPI 3.1). |
| `POST` | `/api/v1/tools/{toolId}/execute` | Run a tool and return GeoJSON outputs. |
| `GET` | `/api/v1/assistant/capabilities` | Read the optional model configuration and destination ID. |
| `POST` | `/api/v1/assistant/plan` | Propose GIS tool settings for review. |

### Calling analyses from AI clients

For Python and Jupyter, or to let an AI client analyze local files and make maps by
dataset ID, use the [Python SDK and local MCP tools](../guide/python-mcp.md).
The lower-level operations below accept raw GeoJSON.

An agent that imports OpenAPI can use `http://127.0.0.1:8000/api/v1/openapi.json`.
For a hosted agent, use the reachable HTTPS address of your deployment with access
control configured at the gateway. Importing the document registers four operations.

| Operation | Use it for |
| --- | --- |
| `run_time_geography` | Build trajectories and identify stays. Set `attributes.time` to the timestamp property and `options.timeWindow` in milliseconds. |
| `run_stkde` | Estimate density in space and time. Set `options.nTimeSlices` for the number of slices. |
| `run_space_time_cube` | Count observations, estimate person-time or inspect coverage. Choose `options.cubeMeasure` and `options.timeSlices`. |
| `run_space_time_prism` | Compute reachable road fragments and endpoint time windows between two timed anchors. |

For the raw OpenAPI-to-MCP adapter, start the analysis backend from the repository root and
leave it running. You can also use the backend started by `./dev.sh`.

```sh
cd app/back-end
uv run python -m flask --app app run --port 8000
```

In a second terminal at the repository root, register the tools with Codex.

```sh
codex mcp add chronogeolab-raw -- "$(command -v uv)" run --script "$PWD/scripts/analysis_mcp.py"
```

For other stdio MCP clients, use `uv` as the command and
`["run", "--script", "/absolute/path/to/scripts/analysis_mcp.py"]` as the arguments.
Append `--api-base` and the API URL to the arguments if Flask runs at a different address.
The first launch installs the adapter's dependencies. It uses the same operations as
the OpenAPI import. [FastMCP OpenAPI integration](https://gofastmcp.com/docs/integrations/openapi)

Try asking the client “Use ChronoGeoLab to build a walking prism from
(-79.380, 43.650) at 10:00 UTC to (-79.379, 43.650) at 10:08 UTC on January 1,
2025. Use the straight two-way road joining those coordinates. Report the time budget
in seconds and the reachable road length in metres.” The anchor features carry
`total_budget_sec` and `network_length_m`.

For trajectory and grid analyses, the client sends a WGS84 GeoJSON FeatureCollection
as `data` and receives output layers in `outputs`. The client can include those
coordinates and timestamps in the context it sends to its model provider. Each call runs the analysis
immediately and returns `runMeta.summary` and `runMeta.warnings`. The summary counts
features across all output layers. To count stays, select features with
`properties._dataset_type` equal to `stay-point`. Their `_stay_duration` is in seconds.
With large datasets, an application can insert the GeoJSON into the HTTP request itself and pass just
the relevant result fields back to its model.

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

### Space-Time Prism

`POST /api/v1/tools/space-time-prism/execute` runs Network + Hull. Omit
`prismMode` or set it to `network-hull`. Any other model identifier returns
HTTP 400. Supply two timed anchors in `options` with longitude, latitude and
an ISO timestamp or Unix epoch milliseconds. The earlier point becomes A.
The time budget must be positive and at most 120 minutes.

```json
{
  "options": {
    "prismMode": "network-hull",
    "_anchorA": { "lng": -79.3801, "lat": 43.6521, "timestamp": 1700000000000 },
    "_anchorB": { "lng": -79.3784, "lat": 43.652, "timestamp": 1700000480000 },
    "speedMode": "walking",
    "minActivityMinutes": 0,
    "timeSlices": 15,
    "roadNetworkData": {
      "type": "FeatureCollection",
      "features": [{
        "type": "Feature",
        "properties": { "highway": "residential" },
        "geometry": { "type": "LineString", "coordinates": [[-79.3801, 43.6521], [-79.3784, 43.652]] }
      }]
    }
  }
}
```

Use walking, cycling, transit, driving or custom speed (1–120 km/h).
The minimum activity defaults to zero. The viewer samples 2–30 times (default 15).
The backend uses OpenStreetMap when road data is omitted. The road extent limit
follows the travel mode or a positive `maxAnalysisAreaKm2` override.
Infeasible trips and oversized requests return HTTP 400 with empty `outputs`.
Supported road tags include `highway`, `oneway`, `oneway:foot`, `oneway:bicycle`,
`junction`, `access`, `vehicle`, `motor_vehicle`, `bus`, `bicycle`, `foot`,
`maxspeed`, `maxspeed:forward` and `maxspeed:backward`. Profile speeds accept
`speedAdjustment` (off, auto, manual) and `speedFactor`. Auto can use timed
Point features in `data` and the field named by `attributes.time`.

| Output | Geometry and properties |
|---|---|
| `network-pna` | Each MultiLineString member has two coordinates and a matching `windows_sec` entry `[earliest0, latest0, earliest1, latest1, edge_id]`. A stationary solution can be a Point with `[[0,T]]`. |
| `prism-anchors` | Two snapped Points with the original `input_lng` and `input_lat`, `anchor_role`, `anchor_label`, `z`, `_timestamp` and `prism_model`. Summary fields include `total_budget_sec`, `shortest_path_sec`, `min_activity_sec`, `max_activity_sec`, `time_slices`, `speed_mode`, `speed_factor`, `network_length_m`, `snap_a_m` and `snap_b_m`. Both snaps have zero access time (`access_sec`). |

The optional `road_tiers` array aligns with the road members. Classes range
from 1 for motorways and trunks to 6 for service roads and tracks. Ramps
inherit their parent road class. The viewer uses tiers for display filtering.

All time windows are seconds from A. **Export prism GeoJSON** expands each road
interval into a line with earliest, latest and dwell seconds for its first and
last endpoint. It adds the `network-slices` lines and points, snapped 2D anchors
with time and display height attributes, and collection-level `settings`,
`summary` and `warnings`. The browser computes the hull for display.
See the [algorithm](/tools/space-time-prism-algorithm).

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
