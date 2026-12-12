# Python and MCP integration plan

**Status** · P1–P4 implemented in the source tree. See the
[installation and usage guide](../guide/python-mcp.md) for the working interface,
the [analysis API](../reference/api.md) for the HTTP contract and
`python/examples/quickstart.ipynb` for a runnable study. Live sessions, embedded
MCP Apps and remote MCP hosting remain out of scope. This document preserves the
original design goals and the acceptance checks.

The SDK lives in `python/chronogeolab`. Its wheel builds the offline viewer from
`app/front-end/src/python-viewer.tsx`. Registration stores a normalized GeoJSON
snapshot in the private study directory. Tables stay in JSON until requested as
pandas or CSV. Python and MCP share local presets and map revisions. The web
assistant binds the secondary source at review time in the browser.

## First research workflow

A researcher asks an assistant to inspect a GPS dataset, estimate hourly PM2.5
exposure, explain missing time, map the results and save the individual table.
They then ask for a different color scale and a comparison of 5, 15 and 30 minute
gap limits. Changing colors reuses the same run. Changing the gap limit creates
new runs with comparable settings. A colleague can reproduce each run in Python.

The first release should complete this workflow on one machine with no open
ChronoGeoLab tab. A later release can attach to an authorized live map.

## What we can reuse

| Existing component | Reuse | Gap to close |
| --- | --- | --- |
| Flask tool registry and execution route | Trajectories and stays, STKDE, Cube and Prism already return GeoJSON and run metadata. | Expose named result layers, typed summaries and field validation in Python. |
| OpenAPI and `scripts/analysis_mcp.py` prototypes | Discover operations and check schemas. | Exercise an actual MCP client and provide tools that work with local dataset references. |
| Cube exposure plan and browser matching | Preserve UTC sampling, gap policy, distance limits, coverage and integrated metrics. | Implement local matching for a caller without a browser and verify parity against the existing matcher. |
| Frontend normalizer, `prepareVisualization` and `createDeckLayers` | Render the same layers in the web app, HTML viewer and notebook. | Accept a versioned map description and build a scene without an existing canvas. |
| Presets and assistant dispatcher | Reuse preferred fields, validation, stale-context checks and undo. | Bind multiple sources and support the new Cube measures in the built-in assistant. |

The OpenAPI adapter and standalone viewer are working-tree prototypes at
the time of planning. Verify their dependencies and land the required changes
independently. A clean checkout of `b62b6b9` does not include them.

## Boundaries

```text
Python script / Jupyter ───────┐
                               ├── Python client and local workspace ── Flask analysis API
AI host ── local MCP server ───┘                 │
                                                ├── summaries, tables and run manifests
                                                └── map description + layers
                                                          │
Web app / built-in assistant ──────────────── shared browser renderer
                                                          │
                                                HTML / notebook / PNG
```

Keep Flask stateless. The Python client starts as an HTTP client for the existing
analysis server. MCP calls the same public Python methods. The web app can keep
calling Flask directly. No additional model or API key is needed in the analysis
service. Consider an in-process Python engine later if users need to run without
a server.

### Four objects shared by the clients

| Object | Contents and ownership |
| --- | --- |
| Dataset | A local workspace ID, source fingerprint, schema, geometry, CRS, time convention and field roles. A browser IndexedDB ID only has meaning in its browser. |
| Analysis plan | A versioned tool ID, input roles and dataset references, field mappings, normalized options, optional area and time window. A preset supplies defaults. An executable plan records the actual bindings. |
| Run | An immutable ID, plan, input fingerprints, tool and client versions, units, warnings, quality metrics, named layers and table references. Registration creates a private copy of normalized inputs. |
| Map description | A versioned list of layer references, color field, scale, legend, null style, viewport, time range, slice and playback settings. Store edits separately from scientific parameters. |

For the first release, use a directory chosen by the researcher. Store a small
manifest per run, GeoJSON layers and tables with CSV export. Reopen a run using its manifest
after an MCP process restart. Detect changed source fingerprints before rerunning.
Do not treat the existing `sourceDatasetIds` provenance field as a data retrieval API.

## Python interface

The package name is `chronogeolab`. This example assumes the workspace
contains a trajectory CSV and a matching hourly environmental point layer.

```python
from chronogeolab import Client

lab = Client(workspace="./study", api_base="http://127.0.0.1:8000/api/v1")
gps = lab.trajectory("tracks.csv", longitude="longitude", latitude="latitude",
                     time="dataTime", person="user_id", time_unit="s", crs="EPSG:4326")
env = lab.environment("hourly.geojson", hour="hour")

quality = lab.trajectory_quality(gps, max_gap_minutes=15)
run = lab.dynamic_exposure(
    gps, env, indicator="pm25_ug_m3", unit="µg/m³", threshold=15,
    gap_handling="strict", max_gap_minutes=15,
    observation_start="2026-06-15T05:00Z", observation_end="2026-06-16T05:00Z",
    cell_size_m=1000, time_slices=24, ground_projection=True,
)
print(run.summary, run.warnings)
run.table("people").to_csv("people.csv", index=False)
cells = run.layer("cubes")  # GeoDataFrame
view = run.map(layer="cubes", color="env_value", show_trajectory=False)
view.save_html("exposure.html")
view.show()
```

Researchers should also be able to bring their own results from Python. A
map can start with a GeoDataFrame and combine it with a generated layer.
The example assumes `districts` contains polygons with a known CRS.

```python
comparison = lab.map()
comparison.add_layer(districts, kind="polygon", fill=False, label="Study districts")
comparison.add_layer(cells, kind="cube", color="env_value", label="PM2.5 (µg/m³)")
comparison.save_html("districts-and-exposure.html")
```

Start with points, lines, polygons and Cube layers. Use the same map description
for user-supplied and computed data. Accept only validated style properties and
field references. Record whether a time filter changes only the display or
selects observations for a new analysis.

Support DataFrame and GeoDataFrame inputs alongside files. Require explicit
time units for ambiguous epochs and CRS for unlabelled coordinates. Translate
snake_case options to the documented wire fields once. In particular,
`timeWindow` uses milliseconds, STKDE uses `nTimeSlices` and Cube uses
`timeSlices`. Fail on ambiguous field matches or unsupported options.
Return the resolved plan for review and save a runnable Python example with
relative source references. The model never needs an arbitrary code execution tool.

### Dynamic exposure without the browser

1. Submit the trajectory, options and study area to the existing Cube endpoint.
2. Resolve `exposurePlan.points` locally using the environmental dataset. Match
   dated UTC hours before repeating daily profiles. Preserve input order on
   distance ties, latitude scaling, distance limits, zeros and missing reasons.
3. Submit the same request with the plan ID and ordered values. Let the backend
   compute the final exposure statistics. Reject a stale plan and report how
   to adjust the sampling limits if the sample cap is exceeded.
4. Save the result locally. The environment grid stays with the calling client.
   Trajectories and matched values still travel to the chosen Flask server.
   Use a local server for studies requiring local processing.

Run Python and TypeScript against common matching fixtures. Check UTC offsets,
daily fallback, invalid hours, duplicate coordinates, ties, distance cutoffs,
gap boundaries and area clipping. Compare each sample status before comparing
totals. An integration test should catch a mismatch hidden by equal means.

## MCP tools and result size

Keep the raw HTTP operations available for developers. Offer the assistant a
small set of task-oriented tools with explicit schemas. This follows the
[FastMCP guidance on OpenAPI integrations](https://gofastmcp.com/docs/integrations/openapi).

| Tool | What the assistant gets |
| --- | --- |
| `list_datasets`, `describe_dataset` | Authorized IDs, column roles, counts, time granularity and validation warnings. |
| `trajectory_quality` | Gap sensitivity, score, numerator and denominator. |
| `dynamic_exposure` | A run ID, pooled results, coverage, units, warnings and available outputs. |
| `get_result` | A bounded summary or requested table page. Request individual detail explicitly. |
| `create_map`, `update_map` | Accept registered datasets or named run layers. Return a map ID and revision. Request a preview separately with permission. Editing the style leaves the analysis run unchanged. |
| `export_result` | A reference to a local CSV, GeoJSON, HTML or PNG artifact and its disclosure scope. |

Use [structured tool results and resource links](https://modelcontextprotocol.io/specification/latest/server/tools)
with a short text fallback. Default to aggregate results under a proposed 8 KiB
budget. Keep raw rows, exact paths, person IDs, sample arrays and complete
geometries out of default model responses and logs. Treat dataset labels and
text fields as data. Limit file access to approved inputs and output directories.
Require explicit authorization for sensitive exports, overwrites and external
sharing. A map or HTML file can embed detailed geometry even when a layer is hidden.

Report actionable errors such as `AMBIGUOUS_TIME_FIELD`, `NO_RECONSTRUCTED_TIME`
or `STALE_RUN_INPUT` with safe correction hints. Zero matched time with a
positive reconstructed duration is a valid result with a warning and null mean.

## Visualization delivery

1. **Saved maps.** Build an HTML template that takes a map description and
   normalized output layers directly. Package the viewer assets with the
   Python distribution. Support an offline background with no network calls.
   The existing canvas capture export remains useful for interactive sessions.
2. **Notebook and image output.** Use the same viewer in a notebook or local
   browser. Add optional headless PNG rendering with fixed dimensions, color
   scale, camera, time slice, legend, attribution and a ready signal. Return
   an explicit rendering error if WebGL is unavailable.
3. **Interactive editing.** Add an opt-in session bridge for the active web
   project. Pair to a specific tab, scope the available datasets, validate
   each command and require the expected map revision before applying edits.
   Support preview, undo and disconnect. Browser-only data can execute through
   the existing dispatcher without assigning external file paths.
4. **Additional hosts.** Add an embedded map via
   [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) where
   supported. Keep HTML and PNG as fallbacks. Start with local stdio and defer
   [Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports)
   until remote authentication, per-user storage and retention are designed.

## Delivery and acceptance

| Order | Deliverable | Release check |
| --- | --- | --- |
| 1 | Python client, local workspace, quality preview and dynamic exposure | One script runs from CSV and GeoJSON without a browser. It produces a reproducible manifest, per-person CSV and named GeoDataFrames. |
| 2 | Map description and standalone renderer | Map a GeoDataFrame without running an analysis. Open a Cube run in HTML and Jupyter. Changing the palette or viewing another slice sends zero analysis requests. A different gap limit creates a distinct run. |
| 3 | Local MCP tools and PNG preview | A real stdio client discovers and calls the tools, receives a bounded summary, opens the map, revises it and exports the requested files. Test access outside the workspace and stale IDs. |
| 4 | All four analysis families, presets and the web assistant | Trajectory, STKDE, Cube and Prism examples agree with the web app. Flag missing secondary datasets and record the road network source for Prism. |
| 5 | Live workspace and optional embedded or remote access | A stale edit cannot overwrite a manual change. Disconnect revokes access. A client without inline UI can still retrieve a useful result. |

Use a tiny, checked-in synthetic fixture for CI. Ten minutes at 10, thirty at 30
and twenty missing must produce a mean of 25, an integral of 16.6667 unit-hours,
40 matched minutes and 30 minutes strictly above 10.

For a larger local check, use the 30-person Toronto demo and synthetic hourly
grid with the example settings and sampling limits of 60 seconds, 100 m and a
2,000 m search radius. The reference run used 13,121 fixes and 25,695 samples.
Expect 255,688 matched seconds, a pooled mean near 11.34459 µg/m³ and 100%
coverage of reconstructed time. This is just 9.86% of the 720 planned person-hours.
An assistant should report both shares and identify the simulated environmental
data. The threshold of 15 is an example study parameter. The large grid is a
local development artifact and should not be required to run CI.
