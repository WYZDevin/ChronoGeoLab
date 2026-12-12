# Space-Time Cube research roadmap

::: info Implementation status
The [current Cube](../tools/space-time-cube.md) includes the first phase's
person-minutes, unique individuals, gap handling and quality preview, plus
[dynamic exposure from hourly point grids](../tools/space-time-cube.md#measure-dynamic-exposure).
Activity spaces, potential versus observed activity, raster sampling
and residence comparisons remain proposals.
:::

Three time-geography questions motivate this work. **Where did a person
spend time?** **What conditions did they encounter there?** **Which other
activities could they have fitted between two commitments?** Only the first
two require a reconstructed path. The third can use a hypothetical schedule,
with independent evidence of visits added when available.

## Delivery sequence

| Phase | Research question | First usable result | Effort |
| --- | --- | --- | --- |
| 1. [Time-weighted trajectory processing and data quality](./time-weighted-trajectories.md) | How much time can we locate, and how much is unknown? | Person-minutes by cell and slice, a gap preview and a quality report per person and window | Medium |
| 2. Individual Activity Space Analysis | Where does a person concentrate their time? | 50% and 95% regions, radius of gyration and entropy | Medium |
| 3. Dynamic Environmental Exposure Analysis | What conditions coincide with their path and for how long? | Matched duration, time-weighted mean, integral and time above a threshold | Medium–high |
| 4. Potential vs. Observed Activity Analysis | Which activities fit the available time and which visits have supporting evidence? | Feasible service windows, visit evidence and discrepancies by facility | High |
| 5. Sensitivity and group comparisons | Which conclusions depend on sampling, scale and weighting? | Comparable scenarios, coverage distributions and changes in estimates | Medium–high |

The first milestone combines phases 1 and 2. A researcher with GPS data
alone could inspect missing time and then estimate an activity space. Phase 3
adds an environmental data source. Phase 4 reuses the
[Space-Time Prism](../tools/space-time-prism.md) for feasibility and can use
phase 1 for the observed side of the comparison.

## 1. Account for time before interpreting the map

Keep existing Cube analyses available. Offer **Estimated person-minutes**
as an explicit choice. Let researchers select a person field, an optional
track field, an observation window, a time zone and a maximum gap. Preview
the time retained at several gap limits before choosing one.

Split eligible paths across grid cells and time slices. Keep counts of raw
fixes alongside durations. Distinguish gaps, time outside the study area and
missing environmental readings. The [phase 1 design](./time-weighted-trajectories.md)
defines the denominators, a worked example and checks for conservation of time.

## 2. Individual Activity Space Analysis

Run per person and observation window. Start with the whole reconstructed
path. Offer a separate **stays only** calculation once stay labels can be
joined without double counting. Show how much time each calculation uses.

| Measure | Proposed calculation | Interpretation |
| --- | --- | --- |
| Core and wider activity regions | Sum seconds by cell, divide by total included seconds and rank positive shares in descending order. Include cells through 50% and 95%, keeping all ties at each cutoff. | Report the achieved share and union area. Preserve holes and disconnected patches. The percentages describe shares of time. |
| Radius of gyration | Integrate squared distance to the time-weighted center along each straight segment in projected meters. | Describes dispersion independently of the display grid. |
| Spatial entropy | For positive cell shares `pᵢ`, compute `H = −Σ pᵢ ln(pᵢ)` and `exp(H)`. | Reports how evenly time is distributed and the effective number of cells at this resolution. |

For a segment with endpoints `a`, `b` and duration `w`, the center contribution
is `w(a+b)/2`. Divide the sum by total duration to obtain the center. With
endpoints recentered on it, the contribution to the second moment is
`w(‖a‖² + a·b + ‖b‖²)/3`. Divide the sum by total duration and take the square
root. A uniform 1 km straight trip should yield `1000/√12` meters at every
grid size. A person with no eligible duration has no estimated region or radius.

Later comparisons could include day-to-day overlap, repeat visits, convex
hulls, standard deviational ellipses and kernel density estimates. Spatial
overlap alone provides no evidence of simultaneous presence. See the
[activity space measurement review](https://link.springer.com/article/10.1007/s10109-023-00414-z)
and [scikit-mobility](https://www.jstatsoft.org/article/view/v103i04) for methodological context.

## 3. Dynamic Environmental Exposure Analysis

The current implementation accepts one indicator and a detected or selected
unit. Cut paths at UTC hour changes. For a point layer, sample subsegments at their
midpoints with limits on elapsed time, distance traveled and distance to the
nearest valid reading. Check convergence by halving the sampling steps.
Keep these choices independent of the Cube display grid.

For matched intervals with value `c` and duration `w` in hours, report
`Σw`, the mean `Σ(cw)/Σw`, the integral `Σ(cw)` in indicator-hours where
meaningful, and `Σw` where `c > threshold`. An integral of ambient
concentration cannot establish absorbed dose. Preserve valid zeros. Report
unmatched duration by reason, including missing hours and excessive distance.

**Check.** Ten minutes at 10 units, 30 at 30 units and 20 missing give a
mean of 25 units, an integral of 16.67 unit-hours and 40 of 60 minutes
matched. No matches leave the exposure mean undefined.

Future work includes splitting at known raster cell edges and comparing
residence and mobility estimates over identical matched intervals using
an explicitly supplied residence. The current calculation for compatible
equivalent sound levels uses energy averaging, `10 log₁₀[Σ(w × 10^(L/10))/Σw]`.
Document the weighting and averaging periods when reporting results. See the
[GPS exposure methods comparison](https://pmc.ncbi.nlm.nih.gov/articles/PMC9129269/),
[Kwan on neighborhood effect averaging](https://www.mdpi.com/1660-4601/15/9/1841)
and [FHWA sound descriptors](https://www.fhwa.dot.gov/Environment/noise/resources/sound_descr.cfm).

## 4. Potential vs. Observed Activity Analysis

Start in Prism with two confirmed anchors, a transport scenario, facility
entrances, service hours and a minimum activity duration. Match entrances to
the full directed network before checking reachability. Use feasible time
windows on the road segments, independent of the polygon shown on the map.

For earliest arrival `E`, latest departure `L`, access and return costs
`a` and `b`, intersect `[E+a, L−b)` with each continuous service window.
The activity must fit in one intersection. Two separate eight-minute
openings cannot accommodate a 15-minute visit. Deduplicate entrances by
facility and treat feasible facilities as alternatives.

Independently match diary records or qualified stays to facilities and
times. A single passing fix provides insufficient evidence. Show feasibility,
evidence quality and their agreement separately. Preserve visits that conflict
with the model for review. Missing opening hours or network coverage leave
feasibility unknown. A feasible location with no recorded visit reveals
nothing about the person's preferences.

**Scenario check.** With a reachable interval of 17:20–17:50, moving closing
time from 17:31 to 17:46 raises available time from 11 to 26 minutes. A
17:25–17:42 diary entry then fits the second scenario only. See
[Neutens et al. on opening hours and accessibility](https://doi.org/10.1016/j.jtrangeo.2011.03.004).

## 5. Sensitivity and group comparisons

Vary gap limit, cell size, grid offset and time slice width one at a time.
Report changes in included people, person-hours and estimates. On a fixed
path, changing the display grid may change the core area but should preserve
total person-time, continuous radius and integrated exposure.

Compare the mean of individual estimates with a pooled estimate weighted by
matched time. Report the eligible population, coverage distribution and
exclusion counts for each. Apply the study's disclosure rules to small groups,
including downloadable tables and offline maps.

## Integration and reproducibility

- Keep time allocation in the backend. Reuse the resulting intervals for
  activity spaces, stay labels and exposure. Keep the environmental layer
  local to the browser. A worker could return values and match status keyed
  to a versioned sampling plan, with IDs checked before aggregation.
- Link the 3D stack, 2D ground view, person timeline and quality table.
  Selecting an interval should reveal its source, duration and quality flags.
  Link Prism scenarios to the same person's actual observation window.
- Keep geometry in GeoJSON and provide summary tables as CSV. Record the
  data version, time zone, projection, grid origin, effective boundaries,
  parameters, units, denominators and warnings with each run. Save settings
  and field mappings in presets. Keep personal records out of presets.
- Specify any new optional tables and modes in the [API contract](../reference/api.md)
  alongside changes to backend validation, frontend types, normalization,
  rendering, exports and regression tests. Retain the current behavior for
  requests without a new mode.
