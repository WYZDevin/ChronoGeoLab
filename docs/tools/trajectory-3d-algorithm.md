# 3D Trajectory — Algorithm

> How the tool turns a table of timestamped points into a 3D space-time path,
> detects stays, and exports the result.

This page describes the **computation** behind the 3D Trajectory tool. For the
options that control it, see the [3D Trajectory parameters](/tools/trajectory-3d)
page. For the underlying theory, see [Core Concepts](/guide/concepts).

::: info Where this runs
All analysis currently runs on the Flask backend
(`POST /api/v1/tools/time-geography/execute`). The formulas below are taken from
the backend implementation, which is authoritative. A matching browser
implementation exists but is disabled.
:::

## Pipeline at a glance

```
parse timestamps ──▶ group by subject & sort by time
      │
      ▼
map time → vertical height (Z)  ──▶  build 3D points + connect neighbours
      │                                        │
      ▼                                        ▼
(optional) detect stay points        (optional) flat 2D ground path
      │
      ▼
emit GeoJSON layers (path, stays, ground path)
```

## 1. Reading and parsing input

Each row is a point with a longitude, a latitude, and a timestamp. Coordinates
are read directly from the point geometry as WGS84 (EPSG:4326) longitude/latitude
— **no reprojection** is applied; distances that need meters are computed with a
haversine formula (see [Stay-point detection](#_6-stay-point-detection)).

The **datetime column** is parsed into epoch **milliseconds** with these rules:

- **Numeric** values with magnitude `< 1e12` are read as Unix **seconds**;
  otherwise as Unix **milliseconds**.
- **String** values are parsed with a mixed-format parser, so ISO 8601
  (`2022-09-15 00:02:35`) and human formats (`11/4/2022 0:07`) can coexist in one
  column.
- Timezone-aware values are converted to naive UTC before conversion.

The result is a single `int64` array of timestamps in milliseconds that drives
ordering, the Z axis, animation, and the exported time attributes.

## 2. Grouping and ordering

If a **User ID column** is provided, points are grouped by that field (blank
values become `"unknown"`) and sorted **by user, then by time**
(`lexsort((timestamps, user_ids))`). Without it, all points are sorted purely
chronologically. Each distinct subject also receives a stable integer index used
for coloring.

## 3. Mapping time to the vertical axis

The vertical (Z) axis is time. To keep the 3D scene readable, the full time span
is rescaled to a fixed drawing height derived from the horizontal footprint of
the data:

```
spatial_extent = max(lng_span, lat_span, 1e-9)          # in degrees
total_height   = max(spatial_extent · 111 000 · 0.5, 1000)   # in meters
```

`111 000` is meters per degree of latitude, and the `0.5` factor makes the cube
roughly half as tall as it is wide. A 1000 m floor keeps very small extents
visible.

Each point's height is its position within the time range, scaled to that box:

```
time_progress   = (timestamp − t_min) / (t_max − t_min)   # 0 … 1
scaled_height   = time_progress · total_height
```

The point geometry becomes a 3D `Point(longitude, latitude, scaled_height)`.
`time_progress` is also kept as a `0…1` value and used to color the path along
its length.

## 4. Aligning start times across subjects

When **Align Users by First Day (UTC)** is on and there is more than one
subject, the Z axis measures elapsed time from midnight UTC on each subject's
first recorded day.

```
day(t)          = floor(t / 86 400 000) · 86 400 000      # midnight of that day
user_start[u]   = min day over subject u's points
elapsed[i]      = timestamp[i] − user_start[user(i)]
time_progress   = elapsed / max(elapsed)
```

Because each subject is shifted by a whole number of days, time-of-day is
preserved while different calendar dates line up on a shared *Day 1 … Day n*
axis. Display timestamps are re-anchored to midnight UTC of the dataset's
earliest day plus the elapsed offset.

## 5. Building the path

Points are connected only to their immediate time-neighbours **within the same
subject**. Each point stores the indices of the previous and next point in its
own track, so the renderer never draws a line jumping between two different
subjects.

## 6. Stay-point detection

Enable **Visualize Stay Points** to process each user's fixes in chronological
order. Detection uses original UTC times. Each qualifying visit gets a separate
marker at the midpoint of its displayed time interval, including repeat visits
to the same place.

### GPS sliding window

With **Stay Location Field** blank, ChronoGeoLab follows
[Trackintel's sliding staypoint algorithm](https://github.com/mie-lab/trackintel/blob/261801af20b5639e677afbf9035e5f7fd9d6bfcd/trackintel/preprocessing/positionfixes.py#L479-L579).
Duplicate observations with identical user, time and coordinates count once for
detection. Both trajectory layers keep every input row.

1. Start a window at the first fix. Compare each new fix with this fixed origin.
2. If the interval since the **previous** fix exceeds the maximum gap (15 minutes
   by default), discard the open window and restart at the new fix.
3. Otherwise, a distance **greater than or equal to** the departure threshold
   (100 m by default) ends the window. Keep the stay if the elapsed time up to
   this departure is at least the minimum (5 minutes by default). The departure
   fix starts the next window even when the preceding one was too short.
4. By default, a track ending without a departure leaves its final window
   unconfirmed. **Include Last Stay** retains it if it qualifies, using the
   last fix for both time and position. This applies once per user and does
   not change gap handling.

For example, fixes at 10:00 and 10:03 near a building followed by a departure
at 10:06 give a six-minute stay with **two** member fixes. The departure
contributes only its time. The center uses each distinct member coordinate once,
with a circular mean for longitude so a stay across the antimeridian remains
near 180°, and an arithmetic mean for latitude.

Distance uses the haversine great-circle formula with Earth radius `6 371 000 m`.

```
a = sin²(Δφ/2) + cos φ₁ · cos φ₂ · sin²(Δλ/2)
d = 2 · 6 371 000 · atan2(√a, √(1−a))
```

### Label-based stays

When a **Stay Location Field** is selected, consecutive fixes with the same
trimmed, non-empty label form a visit. A different or blank label, a long gap,
or the end of a user's track closes the visit at its last matching fix.
The minimum duration still applies. The center averages all member coordinates.
Departure distance and **Include Last Stay** apply only to GPS detection.

## 7. Optional 2D ground path

When **Show 2D Ground Path** is on, the tool copies the trajectory to the map
plane by setting every height to `0`. This reference layer reuses the same
colors, times, and neighbour links as the 3D path — it adds a flattened route,
it does not change the 3D result.

## 8. Per-subject color

Each subject index is turned into a distinct hue on a golden-angle sequence, so
adjacent subjects are easy to tell apart:

```
hue = (subject_index · 137.508) mod 360
rgb = HSL(hue, saturation = 0.65, lightness = 0.5)
rgba = [r, g, b, 220]
```

## 9. Output

The tool returns one or more GeoJSON layers. Geometry is 3D
`Point(lon, lat, height)` for the path (height `0` for the ground path and stay
markers keep the centroid height). Key properties on each trajectory feature:

| Property | Meaning |
|----------|---------|
| `_timestamp` | Point time in epoch milliseconds (aligned value when start-time alignment is on). |
| `_original_timestamp_ms` | Original point time in epoch milliseconds. For a stay marker, this is the midpoint of its original interval. |
| `_time_progress` | Position in the time range, `0…1`, used for coloring. |
| `_processed_height` | The point's scaled Z height in meters. |
| `_processed_neighbors` | Indices of the connected previous/next points in the same track. |
| `_sequence` | Position of the point in sorted order. |
| `latitude`, `longitude` | Extracted coordinates. |
| `_dataset_type` | Layer role, e.g. `time-geography-trajectory`, `time-geography-trajectory-2d`, `stay-point`. |
| `_user_id`, `color_rgba` | Present when the data is split by subject. |
| `_elapsed_ms` | Milliseconds from midnight UTC on the user's first recorded day, present when alignment is on. |

Stay-point features additionally carry `_stay_id`, `_stay_duration` (seconds),
`_stay_point_count`, and the original `_stay_start_ms` and `_stay_end_ms` in
Unix milliseconds. Label-based stays also carry `_stay_label`.

::: tip Exported vs. displayed
The map lifts points into 3D for display, but the [exported GeoJSON](/tools/#exporting-results)
keeps flat 2D geometry and stores original time in `timestamp_ms` / `time_iso`.
When aligned, it also stores `display_timestamp_ms`, `display_time_iso` and
`elapsed_ms`. Renderer-only fields are stripped on export.
:::

## Reference axes and time labels

The X/Y/Z axes and the vertical time ticks are generated on the frontend from
the result bounds, not by the computation above. In calendar-time mode the
**Z-Axis Time Labels Interval** chooses the tick spacing (Auto, 1h, 4h, 12h,
24h); if a fixed interval would produce more than ~10 labels it is widened
automatically. In aligned (elapsed-time) mode, ticks are labeled `Day N`, `+Xh`,
or `+Xm` relative to midnight UTC on each subject's first recorded day.
