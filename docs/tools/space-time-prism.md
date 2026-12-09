# Space-Time Prism

> Compute where a subject could have been between two timed anchor points.

**Tool ID:** `space-time-prism`

Open **Prism Explorer** on the map, or select two timed points on a
**3D Trajectory** and choose **Build Space-Time Prism**. Choose a model and
click **Start Building**. Switching models keeps the two anchors, removes
only the current prism and waits for you to build again.

| Model | Travel assumption | What appears on the map |
|---|---|---|
| **Classic** (default) | Any direction in a local plane, at or below a fixed speed | The intersection of two time cones and its elliptical potential path area (PPA). No road download is needed. |
| **Network-based** | Travel on connected, directed road segments | A vertical time window along each feasible stretch of road and the potential network area (PNA) on the ground. |
| **Network + Hull** | Same road rules, with both anchors snapped to the network at zero time cost | A translucent 3D shell around the reachable road slices and the PNA on the ground. |
| **Original** | The existing road-network analysis | The original reachable roads, H3 dwell surface, stacked sheets and focused view. |

## Classic, Network-based and Network + Hull

- **Anchors.** Pick two GPS points or enter a local date and time for any untimed map click.
  Each timed anchor shows the full date, local time and time zone below its label.
  Seconds are always visible, and fractional timestamps also show milliseconds.
  The earlier point becomes A. The positive time budget can be at most 120 minutes.
  Both points must lie within the active research area, if any.
- **Speed.** Classic uses 5, 15, 30 or 60 km/h for walking, cycling, transit
  or driving. Both network models use mode-specific road speeds and permissions.
  Driving respects supported posted and directional limits. Transit uses roads
  at 30 km/h before adjustment and does not model schedules or transfers.
  **Custom** sets a uniform 1–120 km/h, including fractional speeds.
- **Min. activity** defaults to zero. Increasing it retains only locations
  where the full required stay fits between arrival and departure.
  An infeasible trip produces a message. A trip with no time to spare can
  reduce to a line, with a single point at each instant.
- **Time slices** defaults to 15, including A and B. Choose 2–30. This affects
  the sampled times for viewing and export and the smoothness of the hull.
  The underlying time windows and ground projection stay the same.
- **Network data.** Use OpenStreetMap or load a WGS84 GeoJSON FeatureCollection
  of LineStrings or MultiLineStrings. Roads must share vertices at junctions.
  Lines with no tags use the profile's default speed and allow both directions.
  Network-based includes travel between each anchor and its nearest usable
  road. Network + Hull starts and ends on those roads at the selected times.
  Both report the snap distances separately from the length of reachable roads.
- **Speed adjustment.** Both network models default to free flow. Manual scales
  profile speeds by 0.25–1.50. Auto uses fixes from the chosen trajectory and
  person within the anchor interval when available. Otherwise it uses a
  time-of-day estimate for motorized modes and the base speed for walking
  and cycling. A custom speed is fixed.

### Reading the result

The time axis runs upward. In the Network-based **Continuous** view, teal marks earliest arrival
and blue marks latest departure. Hover over a reachable road fragment to see one time window
per endpoint. **First** and **Last** follow the fragment's coordinate order. Either end
can be reached sooner from A. **Earliest arrival** is the soonest you can reach that endpoint
from A. **Latest departure** is the latest you can leave the same endpoint and still reach B
in time. **Available activity** shows the difference between those times in seconds,
rounded to two decimal places.

In Classic, enable **Forward cone** and **Backward cone** to inspect
each constraint. The ground projection shows all feasible locations over the
entire interval. **Time slices** stacks horizontal sections. **Single slice**
shows one instant and offers a slider and playback.

In **Network + Hull**, the blue shell connects the convex outlines of successive
road slices. It can span an inaccessible block or a river. Use the roads to
judge reachability. Clear **3D convex hull** to inspect just the roads or hide
**Reachable roads (3D)** to see the shell alone above the ground projection.
**Single slice** highlights the selected outline and the roads at that instant.
If the sections are all points or straight lines, the continuous view shows
the road time windows. The shell is only a visual aid and is omitted from exports.

**Road detail** controls the ground layer, 3D roads and playback together in
the driving and transit profiles of Network-based and Network + Hull.
**Automatic** hides minor streets on dense networks. **Main roads** gives a
lighter view. Choose **All roads (slower)** to inspect every local street.
The map reports how many segments are displayed when filtering is active.
Changing detail reuses the current result. The blue shell, travel times,
reachable length and GeoJSON always use the full feasible network.

**Focused 3D view** isolates the prism and rescales only its vertical display.
It opens automatically if the trajectory's height would make the prism very
small or flat. Turn focus off to restore the trajectory scale. Use **Edit
parameters** and **Rebuild Prism** to update a result. Display controls work
without a new backend request.

**Export prism GeoJSON** saves the computed projection, timed slices, anchors,
settings, summary and warnings. Network exports include every feasible
subsegment and its endpoint time windows. For walking, cycling and custom speed,
dense overviews may be sampled and single slices retain all intervals.
See the [algorithm](/tools/space-time-prism-algorithm)
and [API fields](/reference/api#space-time-prism-models).

## Original parameters

Most parameters control reachability: a higher speed or longer time budget
expands the prism, a larger required activity time shrinks it.

| Option | Default | Description |
|--------|---------|-------------|
| **Anchor A / Anchor B** | selected on map | The two known space-time points. Place each on a GPS point from the trajectory so it inherits both location and timestamp. The backend orders them by timestamp. |
| **Time Budget** | from anchors | The difference between the two anchor timestamps, up to **120 minutes**. The budget must cover network travel and the minimum activity time. |
| **Travel Speed** | Walking (5 km/h) | Speed profile used to build road travel times: Walking (5), Cycling (15), Transit (30), Driving (60 km/h), or Custom. The strongest control on PPA size. |
| **Custom Speed** | 5 km/h | Manual speed (1–120 km/h) used when **Travel Speed** is Custom. |
| **Speed Realism** | Free-flow | **Free-flow** uses the mode speed directly (optimistic upper bound). **Auto** estimates an adjustment from the loaded GPS trajectory. **Manual** applies the Speed Factor. |
| **Speed Factor** | ×0.70 | Multiplier (×0.25–×1.50) applied to the selected speed when **Speed Realism** is Manual. |
| **Min Activity Time** | 5 min | Minimum time (0–120 min) the subject must be able to spend at a location for it to count as reachable. Larger values shrink the prism. |
| **Time Slices** | 15 | Number of cross-sections (2–30) used to draw the 3D prism. More slices are smoother but cost more to compute and render; the 2D dwell surface is unaffected. |
| **Road Network** | auto-downloaded | OpenStreetMap roads fetched around the anchor area and cached. There is no network picker. |

## Anchor selection and limits

- A red **A** or blue **B** appears on the map as soon as you select an anchor.
  Tilt the map to see the selected point's height and its projection to the ground.
  Click **Clear** on either anchor's row, then click the map to replace that
  anchor. The other anchor stays selected. If you already built a prism in the
  explorer, clearing an anchor removes that result so you can build it again.
- Choose anchors with **different timestamps** — identical timestamps leave no
  positive time window and the backend cannot compute a prism.
- The prism asks: can the subject leave the earlier anchor, visit a location
  for at least the **Min Activity Time**, and still reach the later anchor on
  time? Set the activity time to `0` to count pass-through locations too.
- Prism Explorer rejects a road request before downloading roads when its
  bounding box exceeds the mode's area limit. The limits are **1,500 km²**
  for walking or custom speeds, **4,000 km²** for cycling, **15,000 km²** for
  transit, and **25,000 km²** for driving. Choose anchors closer in time,
  use a slower travel mode, or select a smaller research area.
- **Custom Speed** should reflect a reasonable *maximum* travel speed, not an
  average, unless a conservative average-speed model is intended.
