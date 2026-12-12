# Time-weighted trajectories and data quality

::: info Phase 1 design and implementation status
The [current Cube](../tools/space-time-cube.md) implements strict and
linear gap policies, a shared UTC window, per-person quality and both
presence measures. The design below also considers future work on
individual schedules, local calendar boundaries, configurable projections,
speed and accuracy filters, and stay evidence. See the
[algorithm](../tools/space-time-cube-algorithm.md#presence-measures) for
the precise behavior of the current version.
:::

**How many minutes can we reasonably assign to each place, and how much
time remains unknown?** A device may record every second during a trip
and go silent for hours at a destination. A dense cluster of fixes can
represent a short trip. Silence alone cannot establish a stay.

The proposed map measure is **estimated person-minutes**. It includes
passage through a cell as well as stationary time. Two people spending
ten minutes in the same cell contribute twenty person-minutes. Keep fix
count available separately so researchers can inspect the sampling pattern.

## Start with a gap preview

Before rendering a cube, let the researcher select a person, a day or the
whole sample. Show an interval timeline, the longest gaps, time retained
and time excluded under several gap limits. Shade unknown periods on the
timeline and break the path on the map. Explain each exclusion on selection.

The repository's `demo-datasets/multi-user_30users.csv` contains 13,121 fixes
for 30 synthetic people derived from different days of one person's trace.
There are 13,091 consecutive intervals. Summing each person's first-to-last
fix span gives **480.57 person-hours**. For illustration only, assume a
24-hour observation window per person starting at 01:00 on June 15, 2026
in `America/Toronto`, or **720 planned person-hours** in total. The original
recording schedule is unknown.

| Maximum gap | Intervals excluded | Hours excluded within spans | Hours reconstructed | Share of spans | Share of assumed window |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5 min | 218 | 421.66 | 58.91 | 12.26% | 8.18% |
| 15 min | 130 | 409.55 | 71.02 | 14.78% | 9.86% |
| 30 min | 111 | 403.01 | 77.56 | 16.14% | 10.77% |

At 15 minutes, **0.99% of intervals account for 85.22% of elapsed time
between fixes**. The remaining 239.43 planned hours fall outside those
spans. Raising the limit to 30 minutes adds 6.54 estimated hours under a
stronger assumption about movement. These results motivate previewing
several limits. They cannot establish the correct threshold for a study.

::: details Reproduce the table from the repository root
This check uses Unix seconds, one track per person and only the gap rule.
All fixes fall within the illustrative window. There are no timestamp ties.
The check measures retained time before any spatial allocation.

```python
import csv
from collections import defaultdict
from datetime import datetime, timezone

people = defaultdict(list)
with open("demo-datasets/multi-user_30users.csv", newline="") as source:
    for row in csv.DictReader(source):
        people[row["user_id"]].append(int(row["dataTime"]))

start = datetime(2026, 6, 15, 5, tzinfo=timezone.utc).timestamp()
intervals = []
for times in people.values():
    times.sort()
    assert start <= times[0] <= times[-1] < start + 86400
    intervals.extend(b - a for a, b in zip(times, times[1:]))
assert min(intervals) > 0
span = sum(intervals)
planned = len(people) * 86400
for minutes in (5, 15, 30):
    excluded = [s for s in intervals if s > minutes * 60]
    kept = span - sum(excluded)
    print(minutes, len(excluded), f"{sum(excluded)/3600:.2f}",
          f"{kept/3600:.2f}", f"{kept/span:.2%}", f"{kept/planned:.2%}")
```
:::

## Worked example for one person

Assume a planned window of 09:00–10:00, a 15-minute gap limit, ten-minute
slices and a straight east–west path. Cell A covers `[0, 1000)` meters and
B covers `[1000, 2000)`. The four fixes are at 09:00 (400 m), 09:12
(1,600 m), 09:40 (1,600 m) and 09:50 (1,600 m).

| Period | Decision | A minutes | B minutes | Unknown minutes |
| --- | --- | ---: | ---: | ---: |
| 09:00–09:06 | Move to the cell edge at constant speed | 6 | 0 | 0 |
| 09:06–09:10 | Continue in B until the slice ends | 0 | 4 | 0 |
| 09:10–09:12 | Finish the first segment in the new slice | 0 | 2 | 0 |
| 09:12–09:40 | Exclude the full 28-minute gap, even with identical endpoints | 0 | 0 | 28 |
| 09:40–09:50 | Keep a stationary interval with positive duration | 0 | 10 | 0 |
| 09:50–10:00 | Last fix has no successor | 0 | 0 | 10 |
| **Total** | **22 of 60 minutes reconstructed (36.67%)** | **6** | **16** | **38** |

Cell B in the first slice has **zero fixes and four estimated minutes**.
If the study area contains only B, the map should sum to 16 minutes.
Six known minutes are outside the area and 38 minutes remain unlocated.
The 09:12–09:40 gap has no cell assignment.

## Proposed processing rules

### 1. Establish identity, clock and scope

- Require a person ID or an explicit single-person selection. Allow an
  optional track or session ID within person. Keep different tracks separate.
  Never infer a new person solely from a long gap.
- Accept a planned start and end per person or a shared study schedule.
  A map filter or a first-to-last fix span does not establish planned wear
  time. Use non-overlapping windows for totals. Report overlapping scenarios
  independently.
- Normalize timestamps to UTC, retaining the parsing convention and source
  time zone. Resolve local days with a named time zone, including 23- and
  25-hour days. Require clarification for ambiguous local times. Use elapsed
  time alignment only for display. Keep actual clocks for exposure and visits.
- Choose a suitable projected coordinate system in meters and a fixed grid
  origin for comparisons. Record effective cell edges and slice boundaries
  after any size limits. Start with fixed-duration slices anchored to the
  study clock. Relative alignment and equal-count bins can be evaluated later.

### 2. Decide which intervals can be reconstructed

Sort within person and track by actual time. Retain source row references
and report reordered rows. Use half-open intervals `[start, end)` so each
instant has at most one owner within a person's timeline.

| Condition | Proposed treatment |
| --- | --- |
| Same time and same position | Collapse duplicates for interpolation. Report duplicate count and retain raw fix counts. |
| Same time with conflicting positions | Flag the timestamp and break continuity on both sides. |
| Invalid position or excluded low-accuracy fix | Mark a break at that time. Avoid bridging across the discarded fix. |
| Unparseable time or missing identity | Report the row separately. If its position in a track cannot be established, flag the affected track for review before estimating duration. |
| Positive interval at or below the gap limit | Model constant-speed linear motion, including zero displacement. |
| Interval exceeds the limit | Mark the entire interval unknown. Test the original interval before clipping to a window or slice. |
| Two tracks overlap for the same person | Count identical paths once. Quarantine conflicting overlap as unknown and report its duration. |
| Before the first fix, after the last fix or between sessions | Leave uncovered time unknown. An isolated fix contributes no seconds. |

Record inferred speed and available accuracy information. Start with
diagnostics only. Apply exclusions for speed or accuracy only when the
researcher supplies a threshold and unit. Record which rule excluded each
interval. The interpolation limit and the stay detector's continuity limit
serve different purposes and should remain independent.

### 3. Allocate elapsed time

For an eligible segment from `a` to `b` lasting `d` seconds, use
`x(u) = a + u(b−a)` and `t(u) = start + ud` for `u` from 0 to 1.

1. Find fractions at the observation window, local day and slice boundaries,
   grid crossings and study polygon intersections. Include 0 and 1. Sort
   and merge coincident cuts, including corner crossings.
2. For each consecutive pair `u₀, u₁`, allocate `d × (u₁−u₀)` seconds
   using the midpoint to identify the cell, slice and inclusion in the
   study area. Include lower grid edges and exclude upper edges. Assign a
   line on a shared edge once. Handle a stationary segment by time alone.
3. Preserve fractional seconds until presentation. Split again for stay
   labels or environmental validity intervals when those features are added.
   A stay labels existing seconds. Unclassified time stays unclassified.
4. Aggregate only in-scope pieces. A study boundary must clip the modeled
   path, including holes and multiple crossings. A visual map filter may
   hide geometries while leaving the statistical scope unchanged.

## Quality report and denominators

Compute these quantities per person and window before combining people.
Keep seconds internally. Use minutes or hours with explicit units in the UI.

| Symbol | Quantity | How to use it |
| --- | --- | --- |
| `T` | Planned observation seconds, if supplied | Denominator for planned coverage |
| `S` | First-to-last valid fix span intersected with the analysis window | Diagnostic for gaps within the available record |
| `P` | Reconstructed seconds within the window, before spatial clipping | Show `P/T` when planned and `P/S` as a separate diagnostic |
| `R` | Reconstructed seconds in the study area | Sum of allocated cell seconds. Without a study area, `R = P` |
| `M` | In-area seconds with valid environmental matches, added in phase 3 | Show `M/R` for matching success and `M/T` for the in-area matched share of planned time |

When the schedule is known, reconcile **planned time = unknown time +
reconstructed time outside the area + reconstructed time inside the area**.
Partition unknown time into mutually exclusive reasons. A rejected interval
can have several flags but contributes seconds to one reason only. Unusable
rows without a time contribute to counts only. Never subtract `P−R` from
the tracking coverage numerator.

If a denominator is unknown or zero, return a missing ratio with a reason.
With a positive planned window and a single fix, `P/T = 0` and `P/S` is
undefined. With no schedule, suppress `P/T`. In pooled summaries, divide
sums over the same eligible people and windows. Recompute distinct people
over the selected range.

## First implementation and acceptance checks

1. **Preview.** Parse fixes, report row issues, and compare 5, 15 and
   30 minutes plus a custom value. Show minutes gained as the limit grows.
   Make the chosen setting explicit in the run and preset.
2. **Allocation.** Produce internal intervals with source IDs, person,
   track, window, UTC bounds, projected endpoints, seconds, method and flags.
   Return sparse cell summaries keyed by person, window, cell and slice.
   Include both positive-duration cells with no fixes and fix-only cells.
3. **Inspection.** Link a quality table to the timeline and 3D and ground
   views. Report input counts, duplicates, conflicts, longest gap, excluded
   seconds by reason, `T`, `S`, `P`, `R` and coverage. Export summaries and
   effective settings. Leave raw individual paths out of default exports.

| Test | Expected result |
| --- | --- |
| Four fixes from the worked example | 6 minutes in A, 16 in B, 38 unknown. Restricting to B leaves tracking coverage unchanged. |
| Gap of 900 s and another of 901 s at a 15-minute limit | Keep 900 s. Exclude all 901 s even when only the last minute falls inside the window. |
| Insert fixes along an already eligible segment at the same speed | Per-cell seconds are unchanged. Point counts increase. |
| Cross a grid corner exactly on a slice edge or follow a shared edge | No duplicate time or zero-length fragments. Allocated seconds sum to `R` within numerical tolerance. |
| Two people overlap, or two conflicting tracks belong to one person | Sum different people's time. Flag and exclude a single person's conflicting overlap once. |
| Local midnight and daylight saving transitions | Daily partitions sum to actual elapsed UTC seconds. |
| One fix, all gaps excluded, or no scheduled hours | Preserve counts and exclusion reasons. Suppress ratios with missing or zero denominators. |

## Decisions for discussion

- **Maximum gap.** Should the preview initially highlight 15 minutes or
  require a study-specific selection? A side-by-side preview lets researchers
  judge how much time depends on interpolation before choosing.
- **Observation schedule.** A shared window is simpler for a field session.
  Individual schedules are needed for unequal participation. With neither,
  keep span diagnostics available and leave planned coverage blank.
- **Stationary periods.** The conservative first version leaves long gaps
  unknown even when both endpoints coincide. A later option could use
  independent diary evidence to support a stay and report those imputed
  minutes separately.
