# Space-Time Cube — Algorithm

> How the tool bins fixes, divides reconstructed paths across cells, counts
> individuals and averages environmental readings.

This page describes the **computation** behind the Space-Time Cube tool. For the
options that control it, see the [Space-Time Cube parameters](/tools/space-time-cube)
page. For the underlying theory, see [Core Concepts](/guide/concepts).

::: info Where this runs
The browser matches environmental readings locally. In point mode it sends
an enriched trajectory to Flask. In dynamic mode it sends the trajectory
to obtain sample locations, then resubmits it with the matched values.
The environmental grid stays on the device. See the
[API contract](/reference/api#dynamic-environmental-exposure).
:::

## Pipeline at a glance

The default point pipeline is shown below. [Dynamic exposure](#dynamic-environmental-exposure)
uses [reconstructed intervals](#presence-measures) before allocating time to cells.

```
parse points & time ──▶ build ground grid ──▶ choose time slices
      │
      ▼
bin each point into (time, row, col)
      │
      ├─ count mode:    tally points per cube
      └─ exposure mode: average an environmental value per cube
      │
      ▼
emit cubes + (exposure) coloured trajectory + (optional) 2D ground grid
```

## 1. Reading points and time

Only Point geometries are used. Coordinates are read in WGS84 (EPSG:4326).
Explicit offsets are converted to UTC. Unzoned timestamps use UTC. Numeric
values and numeric strings with absolute value below `1e12` are Unix seconds,
and larger values are Unix milliseconds. Rows with unparseable times are
dropped. Times are then measured as
**elapsed seconds** from the earliest timestamp (or per subject when start-time
alignment is on).

## 2. Building the ground grid

The grid spans the data extent, padded by a robust spatial bandwidth so edge
points are not clipped. Cell size is chosen in this priority:

1. an explicit **cell size in meters** (converted with `111 320` m per degree of
   latitude),
2. a legacy cell size in degrees,
3. **auto**: `min(extent_x, extent_y) / 50`, i.e. a 50 × 50 grid.

Cells are kept square **on the ground** by widening the east-west step
(`cell_size_x = cell_size / cos(latitude)`). A safety cap limits the grid to
**2 500 cells** (50 × 50) for auto grids and **62 500 cells** (250 × 250) when a
cell size is set; larger requests are scaled down uniformly.

## 3. Choosing time slices

The trajectory's time range is divided into slices by one of three methods
(shared with [STKDE](/tools/stkde-algorithm) via the same slicing helper):

- **Equal interval** — `n` equal-width slice boundaries via `linspace`.
- **Equal count** — quantile edges so slices hold similar point counts; heavy
  ties collapse edges (fewer slices, with a warning).
- **Fixed duration** — fixed-length slices, optionally anchored to a wall-clock
  time and snapped so the first slice always covers the earliest point; capped at
  **240 slices**.

Each point is assigned to a slice with a `searchsorted` on the slice edges.

::: warning Alignment vs. anchored slices
When **Align Start Times** and **Fixed duration** are both on, the slice anchor
is ignored (a warning is emitted): elapsed-time-per-subject has no wall-clock
reference to anchor to.
:::

## 4. Binning and the cube stack

Every point is placed into a `(time slice, row, column)` cell:

```
col_idx  = clip( (x − x_min) / cell_size_x , 0, n_cols−1 )
row_idx  = clip( (y − y_min) / cell_size_y , 0, n_rows−1 )
time_idx = clip( searchsorted(slice_edges, t_seconds) , 0, n_slices−1 )
```

The cube stack is a 3D array indexed `[time, row, col]`. Slices are stacked
vertically using the same total-height rule as the other 3D tools, split evenly:

```
total_height = max(spatial_extent_deg · 111 000 · 0.5, 1000)   # meters
cell_height  = total_height / number_of_slices
z_base(slice_i) = i · cell_height
```

Each **non-empty** cube becomes a 3D square `Polygon` at its `z_base`.

## Presence measures

For estimated person-minutes, unique individuals and dynamic exposure, the backend groups
fixes by person and optional track, then sorts each track by UTC time.
Unparseable times invalidate duration estimates for their track. Invalid
positions or conflicting positions at a timestamp interrupt continuity.
Duplicate fixes remain in point counts and collapse for interpolation.

For each consecutive pair, test the original interval against the gap
limit before intersecting with the planned window. Strict skips intervals
longer than the limit. Linear also interpolates those intervals. Neither
mode extrapolates past a track's endpoints or connects separate sessions.
If two eligible tracks overlap for one person, count matching paths once
and mark conflicting portions unknown.

Each eligible interval follows a constant-speed straight line in the
Cube's local longitude/latitude grid. The grid approximates meter spacing
at the center latitude. For an explicit size the presence grid aligns
to multiples of the longitude and latitude steps from zero, keeping
the grid stable when sampling density changes over the same extent.
Auto sizing can move the boundaries. Use local study extents and avoid paths crossing
the antimeridian. The calculation has no road constraints. Stationary
endpoints retain elapsed time under the same gap rules as moving endpoints.

Clip the line to the study polygon, split at slice boundaries, then find
the fractions of each remaining segment at grid crossings. For consecutive
fractions `u` and `v` of a segment lasting `d` seconds, add
`(v − u) × d / 60` person-minutes to the midpoint's cell. A cell includes
its lower edges. Merge simultaneous crossings. Track distinct people with
positive allocated time and take the union across slices for the ground
projection. Preserve cells with fixes or positive duration. The trajectory
layer shows only reconstructed portions.

The [worked example](../contributing/time-weighted-trajectories.md#worked-example-for-one-person)
shows how a 60-minute window can contain 22 reconstructed minutes.

## Dynamic environmental exposure

Start with the reconstructed intervals clipped to the window and area.
Split at every UTC hour boundary. For a piece lasting `s` seconds and
covering `d` meters, take `max(1, ceil(s / sampleStepSeconds), ceil(d / sampleSpacingMeters))`
equal subintervals. Distances use a local approximation of 111,195 meters
per degree of latitude with longitude scaled by the cosine of the midpoint
latitude. The method assumes a local study area.

At each subinterval midpoint, find the nearest valid environmental point
in that UTC hour within `maxMatchMeters`. A dated `timestamp` supplies the
specific hour. An `hour` profile can supply a repeating daily field.
Apply the midpoint reading to the entire subinterval. A missing hour,
invalid readings or a distant match contribute only to unmatched time.
This approximation can miss short changes between samples.

Let `w` be duration in hours and `c` the matched reading. For a scalar,
the cumulative exposure is `Σ(c × w)`, the mean is `Σ(c × w) / Σw`
and time above threshold sums `w` only where `c > threshold`.
For compatible equivalent sound levels in dB or dBA, report
`10 log₁₀[Σ(w × 10^(c/10)) / Σw]` and omit the scalar integral.
Without matches these metrics are null. Coverage divides matched time
by all reconstructed in-area time and is null for a zero denominator.

Accumulate by person before splitting the samples at display slice and
grid boundaries. Allocate the same reading to each piece for its actual
duration. Pool weighted sums and durations to derive the ground projection
and overall result. Display resolution therefore leaves the sampling
locations and overall exposure unchanged.

## 5. Count mode

Without an environment dataset, each cube simply tallies how many trajectory
points fall inside it. The count determines color. Each cube has the height of
one slice.

## 6. Exposure mode

In point mode with an environment dataset, each point carries an environmental value (e.g.
noise or pollution). Two running arrays accumulate the **sum** and **count** of
valid (non-NaN) values per cube, and the cube's exposure is their ratio:

```
env_value(cube) = env_sum(cube) / env_count(cube)      # None if no valid points
```

The join uses the original time before trajectory alignment. Dated readings
match the same UTC date and hour. Rows with only an `hour` match that hour
every day when no dated readings match. Within each matching hour, a k-d tree
finds the nearest reading by squared distance in longitude and latitude.
Ties use the earliest input row. The selected indicator supplies the value,
with automatic selection of the first numeric indicator if left unspecified.
A cube with no valid readings is gray.

### Exposure trajectory

The tool draws the movement path in both modes, split per subject and
time-ordered, as 3D `LineString` segments. Each point's height comes from
interpolating its time onto the slice stack, so the path threads through the
cubes. In exposure mode each segment uses the mean of available endpoint values
on a diverging **blue → red** ramp normalized to the dataset's exposure range.

## 7. The 2D ground projection

When **Show 2D Ground Projection** is on, the cube stack is collapsed over time
(`sum` along the time axis) into a flat grid at Z = 0:

- **count mode** — total points per ground cell across the whole period;
- **point exposure** — mean exposure per ground cell, computed by summing the
  per-slice sums and counts before dividing.
- **dynamic exposure** — time-weighted mean over all matched intervals in a ground cell.

## 8. Multiple trajectories and time alignment

A **Trajectory ID column** keeps subjects separate — important in exposure mode,
where the path is built per subject. With **Align Start Times**, each
trajectory's earliest timestamp becomes its own origin, so tracks recorded on
different dates overlay on a shared *Day 1 … Day n* axis.

## 9. Output

The tool returns **cubes**, **trajectory segments** when at least one path has
two points, and an optional **2D ground grid**.

Cube features are 3D square `Polygon`s with these key properties:

| Property | Meaning |
|----------|---------|
| `count` | Number of points in the cube. |
| `person_minutes` | Estimated person-minutes, including passage and stationary time, in presence modes. |
| `unique_individuals` | Number of people with positive time in the cell, in presence modes. |
| `cube_measure` | Selected measure for reconstructed paths. |
| `env_value` | Environmental mean by fix or by matched time, depending on the mode. Null without matches. |
| `env_field`, `env_unit` | Dynamic indicator and unit. |
| `matched_minutes`, `exposure_coverage` | Matched person-minutes and fraction of reconstructed time matched. |
| `exposure_integral` | Scalar exposure accumulated in indicator-hours. |
| `exposure_threshold`, `above_threshold_minutes` | Optional threshold and matched person-minutes strictly above it. |
| `z` / `z_axis` | Base height of the slice, in meters. |
| `_processed_height` | Height of one slice (used for extrusion). |
| `time_slice_index` | Zero-based ordinal of the slice. |
| `time_slice_count` | Actual number of slices, including empty intervals. |
| `time_value` | ISO 8601 slice-centre time. |
| `time_range` | Human-readable span of the slice. |

Trajectory segments are 3D `LineString`s carrying `time_value` and, in exposure
mode, `env_exposure` and `color_rgba`. Ground-projection cells carry
`count` / `env_value` with `z = z_axis = 0` and `ground_projection = true`. Time
slicing warnings, if any, are attached so the UI can surface them.

::: tip Exported vs. displayed
The map extrudes cubes for display, but [exported GeoJSON](/tools/#exporting-results)
keeps flat 2D geometry and stores time in `timestamp_ms` / `time_iso`. Renderer-only
fields are stripped on export.
:::
