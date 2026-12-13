# Space-Time Cube

> Map GPS fixes, estimated person-minutes, distinct people or environmental
> readings in 3D cells through time.

**Tool ID:** `space-time-cube`

The Space-Time Cube divides the study area into grid cells and stacks those
cells through time. Each **cube** is one location during one time slice.
The default counts fixes or averages matched readings at fixes. For the
calculations behind each measure, see the
[Space-Time Cube algorithm](/tools/space-time-cube-algorithm).

## What should each cube show?

For point counts, expand **Environmental data** if you want to add an environmental grid. For dynamic exposure, the required environmental inputs appear under **Input data**.

The selection determines the number used to color each location during
each time slice. Suppose two people each spend ten minutes in one cell
and together record 30 GPS points during the same slice.

| Selection | Value in this example |
| --- | --- |
| GPS point count / environmental mean | 30 GPS points. If you select an environment dataset, the color shows the average reading at matched points instead. |
| Estimated person-minutes | 20 person-minutes, including time spent passing through. |
| Unique individuals | 2 people. Return trips during the same slice count once per person. |
| Dynamic environmental exposure | If the two people encounter levels of 10 and 30 throughout their visits, the time-weighted mean is 20 regardless of how many points each records. |

A path can cross a cell without a fix. A lone fix contributes zero
minutes and zero individuals under the two presence measures.

## Estimate time and check coverage

1. Select **Estimated person-minutes**, **Unique individuals** or **Dynamic environmental exposure** under
   **What should each cube show?** Choose the person ID column, or confirm that the input
   covers one person. A separate track ID keeps trips apart within a person.
2. Use **Edit gap and time settings** to change the default. At 15 minutes **Strict**
   includes a 15-minute interval and excludes a 16-minute interval in full.
   **Linear** connects fixes across long gaps, including hours or days.
   The quality report lists that additional estimated time separately.
3. Optionally set a shared planned start and end in UTC. The analysis includes
   a quality index automatically. **Preview quality index** calculates it
   before mapping. Select a person and open **Coverage details and timeline**
   to inspect intervals and compare gap limits.
   The preview sends the trajectory to the configured GIS backend.
4. Run the analysis. Hover over a cell to inspect its minutes, distinct
   people and observed point count. Use **Quality CSV** to download one
   row per person, including identifiers and time totals in seconds.

### Trajectory quality index

This 0–100 score measures **time coverage**. Divide the time retained
under Strict at the selected gap limit by the planned duration and
multiply by 100. Without planned times the denominator is the time
between the first and last fix. For multiple people, sum each duration
before dividing. A zero denominator makes the index unavailable.

For example, 22 covered minutes in a planned hour score **36.67 / 100**.
Choosing Linear can fill gaps on the map while leaving the score unchanged.
The index does not measure GPS accuracy. Compare scores using the same gap
limit and observation schedule.

**Coverage** compares reconstructed time with the first-to-last fix span
inside the window. Planned coverage additionally uses the supplied schedule,
including time before the first and after the last fix. Zero denominators
show as unavailable. Tracking quality covers the full path. With a research
area, **Assigned to cells** includes only the portions inside the area.
Neither metric establishes where a person actually was during a gap.

## Measure dynamic exposure

1. Add a trajectory and an hourly environmental point grid. Choose
   **Dynamic environmental exposure**, set the person and time fields and
   check the gap limit. All environmental matching uses actual UTC hours.
2. Choose **Environment Dataset** and **Environmental Indicator**. Verify
   the unit, particularly for sound levels. Open **Exposure settings** to adjust sampling or enter a threshold
   in the same unit. The threshold is a study parameter.
3. Run the analysis. Color represents the mean over matched time. Hover
   over cubes for local metrics. In **Dynamic environmental exposure**,
   switch between the pooled result and a person. **Exposure CSV · all people**
   exports the pooled row, one row per person and the sampling settings.
   The CSV records time in seconds and coverage as a fraction.

For example, consider 10 minutes at 10 µg/m³, 30 minutes at 30 µg/m³ and
20 minutes with no reading. The mean is **25 µg/m³**, the cumulative
exposure is **16.67 µg/m³·h**, and **30 minutes** exceed a threshold of
10 µg/m³. Exposure coverage is **40/60 = 66.67%**. The denominator is
reconstructed time inside the study area. With a schedule, **Matched share
of planned time** divides those same 40 matched minutes by the full planned
duration. Even 100% exposure coverage can represent only a small part of
the planned day. Check the trajectory quality index separately.

The integral describes ambient conditions along the estimated path.
Estimating absorbed dose would require additional information. Use dB or
dBA only for comparable equivalent sound levels. These use energy averaging
and omit the scalar integral. Changing the unit does not convert readings.

## Parameters

| Option | Default | Description |
|--------|---------|-------------|
| **Datetime Column** | — | Required. Field that stores each point's timestamp. Defines the time axis and which slice each point is assigned to. |
| **What should each cube show?** | GPS point count / environmental mean | Choose estimated person-minutes, unique individuals or dynamic environmental exposure for trajectory quality, gap handling and actual UTC time. |
| **Track ID within person** | — | Optional session or trip ID when reconstructing paths. |
| **Gap handling** | Strict | Leave long intervals unknown, or explicitly include them with linear interpolation. |
| **Gap limit (minutes)** | 15 | Largest interval retained by Strict. Also determines which interpolated intervals Linear reports as long gaps. |
| **Planned start / end** | — | Shared UTC observation window, inclusive at the start and exclusive at the end. |
| **Grid Cell Size (meters)** | 0 | Side length of each ground grid cell. `0` auto-detects from the data extent (a 50 × 50 grid); the UI shows the estimated auto size. Explicit small values can be memory-heavy and slow. |
| **Time Slice Method** | Equal interval | How the time range is divided: **Equal interval** (uniform time steps), **Equal count** (similar point count per slice), or **Fixed duration** (real-world periods such as 1 hour or 24 hours). |
| **Number of Time Slices** | 10 | *(Equal interval / Equal count only.)* More slices reveal finer temporal variation but create sparser cubes. |
| **Slice Duration (hours)** | 24 | *(Fixed duration only.)* Length of each slice. Very short durations can produce many empty cells. |
| **Align Slices To** | — | *(Fixed duration only.)* Optional anchor for slice boundaries, e.g. midnight for calendar days. Empty starts at the first trajectory timestamp. |
| **Show 3D Coordinate Axes** | on | Draw labeled X/Y/Z reference axes. Display only. |
| **Z-Axis Time Labels Interval** | Auto | Tick spacing on the vertical time axis. |
| **Show 2D Ground Projection** | off | Aggregate the selected measure across slices. A person who returns to the same ground cell counts once there. |
| **Person / Trajectory ID Column** | — | Person ID for reconstructed paths, or trajectory grouping in point mode. |
| **Align Start Times** | off | Point mode only. Re-base each trajectory to elapsed time from its own first point. Requires a **Trajectory ID Column**. |
| **Environment Dataset** | — | Point grid with a `timestamp` or `hour` field and at least one numeric indicator. Required for dynamic exposure and optional in point mode. |
| **Environmental Indicator** | None | Select a numeric field such as `pm25_ug_m3`. Point mode can auto-select the first numeric non-time field. |
| **Indicator unit** | Detect from field name | Dynamic exposure can recognize suffixes such as `_ug_m3` and `_dba`. Select the unit explicitly for ambiguous names. |
| **Exposure threshold (optional)** | — | Measure matched time strictly above the entered value. |
| **Maximum match distance (m)** | 2000 | For dynamic exposure, exclude readings beyond this distance. |
| **Maximum sampling interval (s)** | 60 | Maximum duration represented by one midpoint reading. |
| **Maximum sampling distance (m)** | 100 | Maximum path length represented by one midpoint reading. |

## Matching environmental readings

Use `timestamp` for measurements taken on specific dates. A trajectory point at
10:35 UTC on January 2 uses readings from 10:00–10:59 UTC on January 2.
Use `hour` (0–23) alone for a daily profile that repeats across dates.
When a reading has both fields, its timestamp takes precedence.
Times without an offset use UTC. Unix seconds and milliseconds are supported.

The closest valid grid point in the matching hour supplies the value.
Cells without readings appear gray. Point mode matches each GPS fix.
Dynamic exposure samples the reconstructed path between fixes and
reports time lost to missing hours, invalid readings and excessive distance.
Zero is a valid measurement. If no time matches, coverage is zero and the
mean is unavailable. Check the dates, time zones, indicator and search radius.

## Notes

- Dynamic exposure approximates a point field along a straight-line path.
  Halve both sampling limits and compare the results to check sensitivity.
  Runs are limited to 250,000 samples. Use a shorter window or larger steps
  if needed.
- Start with the auto **Grid Cell Size** (`0`). Explicit fine grids give more
  local detail but make the stack sparse, slow, and memory-heavy.
- Match the **Slice Duration** to the question: hourly slices for within-day
  exposure, daily slices for longer routines.
- Use the [time player](/guide/map-controls#time-player) to inspect a single
  slice or reveal the stack and trajectory one interval at a time.
- In point mode, when multiple indicators exist in the environment dataset, set the
  **Environmental Indicator** explicitly — auto-pick may choose the wrong
  field, and the map will still render with colors representing the wrong
  measurement.
