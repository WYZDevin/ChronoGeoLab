# Python, Jupyter and local MCP

Run the same four GIS analyses from a notebook, a script or an AI client. The
Python package calls the [analysis API](../reference/api.md) directly. You can
inspect saved runs, map your own data and export figures with the server stopped.

The backend package also runs directly in Python without a server. Use
[`compute_pna`](../tools/space-time-prism.md#compute-the-potential-network-area-in-python)
for reachable road fragments or
[`compute_stp`](../tools/space-time-prism.md#compute-a-prism-directly-in-python)
for a network prism with anchors and time slices.

## Group analysis in Python

For an individual case, use [One ID](/guide/workflow#choose-one-person-or-map-a-group).
For group maps and full reports, keep **All IDs**. To define your own
groups, download the example under **Group analysis in Python** in the tool
list or below a multi-person Cube report. It only needs Python 3.10+ and
reads local CSV files. The repository copy is at
`app/front-end/public/examples/group_analysis.py`.

1. In Space-Time Cube, select a **person ID**. Use person-minutes or unique
   individuals for a Quality CSV, or dynamic exposure for an Exposure CSV.
2. Save the script and report in the same folder. For comparisons, add a
   `groups.csv` with one row per person. Copy IDs exactly from the report.
   The two sample IDs below illustrate how to label two groups.

   ```csv
   person,group
   A,North
   B,South
   ```

3. Run the example in that folder. Omit `--groups` to summarize everyone.
   Omit `-o` to print the table. The example only writes new files.

   ```sh
   python group_analysis.py trajectory-quality.csv
   python group_analysis.py dynamic-exposure.csv --groups groups.csv -o exposure-by-group.csv
   ```

Quality output reports strict person-minutes, the mean of individual coverage
percentages and pooled coverage weighted by planned time or recorded span.
People with a zero-length window have no coverage score. Exposure output
counts people with matches, reports matched time and coverage, and weights
readings by matched seconds. Sound levels use energy averaging. It skips
the precomputed pooled row. Groups with no matches have a blank exposure
estimate. Use one export per run. Duplicate or unassigned IDs stop the
calculation. For repeated runs from raw GPS, use the SDK below and
[batch parameter comparisons](#reuse-a-run-or-map).

## Install from the repository

From the repository root, start the GIS service and leave it running. Skip this
step if the development server is already running.

```sh
cd app/back-end
uv run python -m flask --app app run --port 8000
```

In a second terminal at the repository root, use Node 24 for the initial viewer
build. Skip `npm ci` if the frontend dependencies are already installed.

```sh
npm --prefix app/front-end ci
cd python
uv venv --python 3.12
uv pip install '.[mcp,notebook,png]'
.venv/bin/python -m ipykernel install --sys-prefix --name chronogeolab --display-name ChronoGeoLab
.venv/bin/python -m playwright install chromium
.venv/bin/jupyter lab examples/quickstart.ipynb
```

Choose the **ChronoGeoLab** kernel and **Run All Cells**. The seven synthetic
fixes, two hourly readings and small road network are in `python/examples`.
The example writes to `examples/study` and `examples/outputs`. You can also
install a built wheel into an existing environment with `pip install
'./chronogeolab-0.1.0-py3-none-any.whl[mcp,notebook,png]'`. A wheel includes the
offline viewer. Only PNG and MCP image previews need Playwright and its browser.
Analysis uses `http://127.0.0.1:8000/api/v1` by default. Pass `api_base` to
`Client` or set `CHRONOGEOLAB_API` to change it.

## Python example

Run the following from `python/examples` in the SDK environment.

```python
from chronogeolab import Client

lab = Client(workspace="study")
gps = lab.trajectory("tracks.csv", time="dataTime", person="user_id",
                     longitude="longitude", latitude="latitude", crs=4326)
grid = lab.environment("hourly.geojson", hour="hour")
quality = lab.trajectory_quality(gps, max_gap_minutes=15)
print(quality.summary["quality"], quality.warnings)

run = lab.dynamic_exposure(
    gps, grid, indicator="pm25_ug_m3", threshold=10, max_gap_minutes=15,
    observation_start="2025-01-01T10:00Z", observation_end="2025-01-01T13:00Z",
    cell_size_m=100, time_slices=6,
)
print(run.id, run.summary["exposure"], run.warnings)
run.table("people").to_csv("people.csv", index=False)
cells = run.layer("cubes")
view = run.map("cubes", color="env_value", label="PM2.5 · µg/m³")
view.update(camera={"pitch": 48}, palette=["#19497b", "#50b9ae", "#ffca60"])
view.save_html("exposure.html")
view.save_png("exposure.png", width=1280, height=800)
view.show()
```

The pooled time-weighted mean is **25 µg/m³**. The integral is 16.67 µg·h/m³.
Only 40 of 60 reconstructed minutes have readings. The same 40 minutes cover
11.11% of 360 planned person-minutes. Person B has a missing mean. The integral
measures ambient concentration over time. It cannot establish absorbed dose.

### Data and time conventions

- Pass a CSV, GeoJSON FeatureCollection, pandas DataFrame or GeoDataFrame.
  Give tabular coordinates an explicit CRS and field names. GeoJSON defaults
  to WGS84. Set a GeoDataFrame CRS before registration. Local snapshots are
  stored in EPSG:4326. Use `gps.frame()` to retrieve a GeoDataFrame.
- For an epoch column, explicitly set `time_unit="s"` or `time_unit="ms"`.
  ISO timestamps use their offsets. Unzoned timestamps are interpreted in UTC.
  For duration measures, identify people or explicitly select `single_person=True`.
- Environmental inputs must be points. Choose `timestamp="timestamp"` for
  dated observations, `hour="hour"` for a repeating UTC profile (0–23), or
  both for dated hours with a daily fallback. Use a numeric indicator.
  The Python client matches the server's sampling plan locally. The server
  receives GPS features and matched values. The full grid remains local.
- Use `area=lab.dataset("boundary.geojson")` to clip a supported analysis to
  polygons. The quality preview evaluates complete paths before area clipping.

### Analysis methods

| Method | Main settings and results |
| --- | --- |
| `lab.time_geography(gps, visualize_stay=True, include_last_stay=True, show_2d=True)` | Trajectory, optional ground path and stays when detected. `time_window_minutes` is the gap limit. |
| `lab.stkde(gps, time_slices=4, cell_size_m=50, ground_projection=True)` | Density by confidence level and optional ground layer. Spatial bandwidth uses degrees, temporal bandwidth uses seconds. |
| `lab.space_time_cube(gps, measure="person_minutes")` | Choose `point_count`, `person_minutes` or `unique_individuals`. Use `dynamic_exposure` for a second input. |
| `lab.trajectory_quality(gps)` | Quality index, sensitivity and `table("quality")`. No map layers. |
| `lab.dynamic_exposure(gps, grid, indicator="pm25_ug_m3")` | Weighted summaries, individual table, cells and path. The search radius defaults to 2,000 m. |
| `lab.space_time_prism(start=a, end=b, roads=lab.dataset("roads.geojson"))` | Give each anchor `lng`, `lat` and an ISO `timestamp`. The network and anchors render together. Use local roads for repeatability. `use_osm=True` explicitly permits external road retrieval in place of `roads`. |

`run.layers` and `run.tables` list available names. Inspect `run.manifest` for
the input IDs, fingerprints, normalized parameters, versions and output checksums.

### Reuse a run or map

```python
run.save_preset("pm25", replace=True)
repeat = lab.run_preset("pm25", gps=gps, environment=grid)
variants = lab.batch("trajectory_quality",
                     [{"max_gap_minutes": n} for n in (5, 15, 30)], gps=gps)
print(lab.compare(variants)[["settings.max_gap_minutes", "quality.qualityIndex"]])
print(lab.get_run(run.id).python())  # run the generated code from the study directory
changed = run.rerun(max_gap_minutes=10)
view.update(camera={"slice_index": 2}, opacity=0.8)
overlay = lab.map().add_layer(gps.frame(), label="GPS")
overlay.add_layer(cells, kind="cube", color="env_value")
overlay.save_html("overlay.html")
```

A preset stores parameters, including Prism anchors where applicable. Supply
dataset IDs or objects each time. Python and MCP share one workspace. Browser
presets stay in the browser. Registration copies normalized data into
`<workspace>/.chronogeolab`. Changing a source file requires registration again.
Reopening a saved run uses its snapshot. Use a trusted private directory and
retain it with your study. New analyses receive new IDs. A map edit only changes
its revision. Retrieve saved work with `lab.list_runs()`, `lab.list_maps()`,
`lab.get_run(id)` and `lab.get_map(id)`.

The offline renderer uses WebGL2 with a plain background. In a trusted notebook,
place `view` at the end of a cell. If the notebook host blocks interactive HTML,
open the exported HTML in a browser. Layer visibility, pan, rotation and playback
are interactive. Use `update` to persist the desired camera, zero-based
`slice_index`, palette, domain, opacity or numeric display minimum. Set
`slice_index` to `None` for all slices. Hiding a layer leaves its data in HTML.
Select only the layers you intend to share.

## Connect an AI client

Use the installed `chronogeolab-mcp` as a local stdio command. For example, from
the repository root, after installation, configure Codex with the synthetic data.

```sh
codex mcp add chronogeolab -- "$PWD/python/.venv/bin/chronogeolab-mcp" \
  --workspace "$PWD/python/examples/study" --inputs "$PWD/python/examples" --allow-export
```

For another MCP client supply the same executable and arguments with absolute
paths. Use `--api-base` for a different trusted backend. No model key is required
by the SDK. The host manages the model and starts the process.

| Permission | Effect |
| --- | --- |
| `--workspace DIR` | Required. Gives the client access to registered data, metadata and aggregate results. It can run analyses and create maps and new presets. |
| `--inputs DIR` | Allow discovery and registration of CSV and GeoJSON files directly inside one chosen directory. |
| `--allow-export` | Write new HTML, PNG, CSV, GeoJSON or Python files to `<workspace>/exports`. Exports can include sensitive data. |
| `--allow-details` | Permit individual table pages. With export access, also allow PNG previews and MCP resource reads of exported files up to 2 MB. |
| `--allow-osm` | Permit external road retrieval when explicitly requested for a Prism. |

Try asking the AI client to do the following.

> List the inputs and register tracks.csv as a trajectory using dataTime,
> user_id, longitude, latitude and EPSG:4326. Register hourly.geojson with hour.
> Check trajectory quality, then estimate pm25_ug_m3 with a 15 minute strict
> gap limit and a threshold of 10. Use 10:00–13:00 UTC on January 1, 2025 as
> the planned window. Explain both coverage measures. Map just the cubes by
> env_value and export the HTML. Change the palette without rerunning.
> Compare gap limits of 10 and 15 minutes and export the per-person CSV.

`list_datasets` and `describe_dataset` return field metadata. Use `gps`,
`environment`, `roads` and `area` IDs at the top level and put analysis
parameters in `options`. The six analysis tools use the Python names above.
`get_result` and `list_results` reopen work. `create_map` can append to a map
using `append_to_map` and `revision`. `update_map` requires the latest revision.
`save_preset`, `list_presets`, `run_preset` and `compare_runs` support follow-ups.
Structured result pages have an 8 KiB budget. Treat dataset and field names as
potentially sensitive, even with detail access disabled. Only expose trusted
datasets. AI clients may forward tool results to their model provider.
