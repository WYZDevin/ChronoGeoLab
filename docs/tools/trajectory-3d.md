# 3D Trajectory

> Visualize movement trajectories in 3D space-time (X = longitude, Y = latitude,
> Z = time).

**Tool ID:** `time-geography`

The 3D Trajectory tool is the best first view of a movement dataset. It draws
each subject's **space-time path** as a line that climbs as time advances:
near-vertical segments usually indicate stays, long shallow segments faster
movement. For the computation — how time becomes the vertical axis, how stays
are detected, and what the output contains — see the
[3D Trajectory algorithm](/tools/trajectory-3d-algorithm).

![3D Trajectory Visualization](/screenshots/3d-trajectory.png)

## Parameters

Under **Optional settings**, turn on **Visualize Stay Points** to mark stops.
Expand the indented **Stay detection** row to change how stops are detected.
Turning off **Visualize Stay Points** hides those settings and keeps your edits
if you turn it back on while configuring the same analysis.

| Option | Default | Description |
|--------|---------|-------------|
| **Datetime Column** | — | Required. Field that stores each point's timestamp. Defines point order, the Z-axis height, time labels, animation, and exported `timestamp_ms` / `time_iso` values. |
| **Show 3D Axis** | on | Draw labeled X/Y/Z reference axes around the result. Display only. |
| **Show 2D Ground Path** | off | Add a flattened copy of the route at Z = 0 as a geographic reference. Does not change the 3D path. |
| **Z-Axis Time Labels Interval** | Auto | Tick spacing on the time axis (Auto, 1h, 4h, 12h, 24h). Auto picks a spacing from the data's time span. |
| **User ID Column** | — | Field that identifies separate people, devices, or trajectories. Splits the input into separate colored paths. |
| **Align Users by First Day (UTC)** | off | Place midnight UTC of each user's first recorded day at Day 1. Each point keeps its UTC time of day. Requires a **User ID Column** and at least two users. |
| **Visualize Stay Points** | off | Mark places where the subject lingered, such as home, work, or long visits. |
| **Stay Location Field** | — | Leave empty for Trackintel sliding detection from GPS. Selecting a column groups consecutive points with the same non-empty label. |
| **Departure Distance (meters)** | 100 | GPS only. The first point at least this far from the window's first point marks departure. |
| **Include Last Stay** | off | GPS only. Keep each user's final stay if it meets the minimum duration even without a recorded departure. |
| **Maximum Gap Between GPS Points (hours)** | 0.25 (15 min) | A longer gap discards an unconfirmed GPS stay. For labels it closes the stay at the last matching point. |
| **Minimum Stay Duration (minutes)** | 5 | Time from the first point to departure, or to the last included point for a labeled or final stay. Equality qualifies. |

## Notes

- **Datetime Column** is the parameter that matters most. If it points at the
  wrong field, or the field mixes formats, the path can appear out of order,
  flattened to one height, or stretched across an unexpected time range.
- Set a **User ID Column** for any multi-subject dataset. Without it, all points
  are treated as one trajectory and the tool may draw false connecting lines
  between different people.
- Use the eye button beside a user in the trajectory legend to hide or show that
  user's 3D path, ground path, and stay markers together. This affects the map.
  GeoJSON downloads include the full analysis output.
- Use the player's **Time window** to inspect a particular interval across
  the 3D path, ground projection, and stay markers. See the
  [time window controls](/guide/map-controls#trajectory-time-window).
- Use **Align Users by First Day (UTC)** to compare daily patterns across users
  recorded on different dates. The player shows the aligned day and UTC clock
  time. Hover over a path or stay marker to see its original time and aligned
  display time. GeoJSON stores the original time in `timestamp_ms` and
  `time_iso`, with aligned time in `display_timestamp_ms` and `display_time_iso`.
- Set the **Maximum Gap Between GPS Points** to suit your sampling interval.
  With sparse data the entire interval up to the first departure counts toward
  the stay. For example, two points 10 minutes and 200 m apart can produce a
  10-minute stay at the first point under the defaults. Reducing the maximum
  gap below 10 minutes prevents that inference.
  Hover over a stay marker to see its start and end in UTC, duration, and GPS
  point count. GeoJSON exports include the original stay boundaries as
  `stay_start_ms` and `stay_end_ms`.
