# Space-Time Prism — Algorithm

Given anchors A and B, let T be their time difference in seconds.
At location x, E(x) is the earliest arrival from A and L(x) is the latest
departure that still allows arrival at B on time. Both are measured from A.
With a required activity duration h, the Explorer keeps locations where
`L(x) − E(x) ≥ h`. A horizontal cut at elapsed time t also requires
`E(x) ≤ t ≤ L(x)`. This shows where someone can be present during the trip,
including time spent at the activity. The latest time to **start** a stay
of length h is `L(x) − h`.

See [Explorer controls](/tools/space-time-prism) and
[Core Concepts](/guide/concepts#the-space-time-prism).

## Classic

The backend solves the inverse geodesic problem on WGS84 and constructs a
local azimuthal equidistant plane centered at the geodesic midpoint. With
constant speed limit v, `E = distance(A,x)/v` and `L = T − distance(x,B)/v`
in that plane. A cut intersects the discs of radii `vt` and `v(T−t)` with
the activity-feasible ellipse. Its foci are A and B and its axes satisfy

```
a = v(T − h) / 2
c = distance(A,B) / 2
b = sqrt((a − c)(a + c))
PPA area = πab
```

If a is smaller than c, travel plus activity cannot fit. Equality produces
a segment or a point. The analytic area stays fixed when changing the number
of cuts. The exported polygon approximates the curved boundary with 192
segments. The 3D mesh joins each boundary time window to the corresponding
apex. A positive minimum stay adds a vertical strip along that boundary.

## Network-based

The backend uses a local UTM projection. It splits each input line at its
vertices and inserts both snap points, including two snaps on the same edge.
Roads connect at shared vertices. Access links are directed outward from A
and inward to B. The access speed is 5 km/h or lower under slowdown, or
the specified custom speed. Road costs use supported OSM access, one-way,
roundabout and speed tags. The model assumes static costs, with no turn
restrictions, time-dependent closures or scheduled transit.

Two bounded Dijkstra searches compute distances from A and to B, the latter
on the reversed graph. For fraction s on u → v with forward and reverse
costs F and R, unavailable directions contribute no candidate.

```
E(s) = min(dA(u) + sF, dA(v) + (1−s)R)
L(s) = T − min(dB(u) + sR, dB(v) + (1−s)F)
```

The solver splits at every change of cheapest route. Within each piece
both bounds are linear. It clips the piece where `L − E ≥ h`, then uses
both inequalities at the same fraction s to render or export a time slice.
A road can contribute two separate intervals. Network length counts each
retained interval once and excludes the anchor access links. The ground
projection remains a collection of lines or points. The mesh follows the
roads without filling space between disconnected streets.

For example, at 1 m/s with a 600 s budget, a 400 m route leaves 200 s
for a detour and activity. A two-way dead end at its midpoint is reachable
up to 100 m. Requiring 120 s of activity reduces that distance to 40 m,
giving 440 m of reachable roads including the main route.

## Network + Hull

Both searches start at the snapped positions on the road graph. The solver
omits access links and keeps the full time budget between the snaps. It uses
the Network-based direction rules, speed profiles, minimum stay and interval
clipping. The first and last cuts are the snapped anchor points.

For each sampled instant, the viewer clips the roads to their feasible
intervals and takes the 2D convex hull of the resulting endpoints and isolated
points. It also samples intermediate times to smooth the surface. As in
Original, it resamples each nondegenerate outline along 48 rays and joins
successive rings with triangles, closing the ends at A and B. If no section
has area, the viewer falls back to the road time windows.

The shell can bridge gaps between roads. Its area and volume play no part
in the PNA, reachability, activity times or GeoJSON export.

### Road detail in both network models

Driving and transit views use one selection for the ground, 3D roads and
playback. The viewer keeps access links, segments along fastest routes and
roads within ten seconds of either anchor. It drops lower road classes first,
keeping ramps with the corresponding highway class. Automatic targets up to
15,000 segments and decreases that target above 15 slices. Main roads targets
7,500 and prioritizes secondary roads and above. On single-class or untagged
networks that still exceed the target, the viewer favors smaller detours from
the fastest trip. Protected segments and equal-cost ties can exceed the target.

On dense, filtered stacks the viewer can merge two adjacent segments through
a degree-two vertex when the deviation is at most 0.5 m. Ground geometry and
individual time slices retain the selected road coordinates. All roads restores
the full set. Full-network hulls reuse the boundaries of segments present over
identical sample intervals and include each partially clipped segment at the
corresponding instant. Filtering never changes those boundaries.

## Original

The following pipeline describes the retained **Original** option
(`gps-road-network`). Its H3 dwell surface applies only to this model.

### Pipeline at a glance

```
two anchors (A, B with lon/lat + time)
      │
      ▼
order by time ──▶ time budget T, travel budget K = T − activity
      │
      ▼
check time limit and road download extent
      │
      ▼
download OSM roads around anchors ──▶ build weighted graph (edge cost = length / speed)
      │
      ▼
snap A and B to nearest edges
      │
      ▼
forward Dijkstra from A  +  backward Dijkstra from B
      │
      ▼
keep edges where reach(A) + reach(B) ≤ K   ← the potential path area
      │
      ├─ lift each edge to a height from its time window → 3D prism
      └─ aggregate slack time into H3 cells → flat dwell surface
```

### 1. Anchors and the time budget

The two anchors are ordered by timestamp (swapped if needed) so A is the earlier
point. From them:

```
T = t_B − t_A                     total time between the anchors
A_min = minimum activity time     (default 5 minutes)
K = T − A_min                     time actually available for travel
```

`K` is the round-trip travel budget: a place is reachable only if the subject can
get there from A **and** still reach B, while leaving at least `A_min` free.
The anchor interval and any explicit time budget are each limited to 120 minutes.

### 2. Downloading the road network

Roads are pulled from OpenStreetMap (via the Overpass API) for a bounding box
around the two anchors, padded by how far the fastest allowed speed could travel
in the available time (with a safety margin). Highway types are filtered by mode
— driving keeps through-roads (motorway → tertiary), walking adds footways and
paths and drops motorways.

The backend intersects the download box with the research area's bounding box
when a research area is active. It checks the resulting extent before accessing
the road cache or requesting OSM data. Requests above the mode's area limit
return an error. For a supplied road dataset, the backend checks its bounds
after any research-area filtering and before building the graph.

For requests within the area limit, results are cached in memory and on disk.
A larger cached extent can be clipped and reused when it covers the request.

### 3. Building the travel-time graph

The road lines are projected to a local metric (UTM) CRS and split into
edges between consecutive vertices. Shared endpoints are merged into shared nodes.
Every edge is weighted by its **free-flow travel time**:

```
edge_cost_seconds = edge_length_meters / speed_meters_per_second
```

Edge speed comes from the road's OSM `maxspeed` tag when present, otherwise from
the mode profile's speed for that highway class, otherwise the mode default. The
travel modes map to these base speeds:

| Mode | Speed |
|------|-------|
| Walking | 5 km/h (≈ 1.39 m/s) |
| Cycling | 15 km/h (≈ 4.17 m/s) |
| Transit | 30 km/h (≈ 8.33 m/s) |
| Driving | 60 km/h (≈ 16.67 m/s) |
| Custom | user-set (1–120 km/h) |

### 4. Speed realism

The cached graph stores free-flow speeds. Real travel is usually slower, so a
single **factor** `f` scales all speeds without rebuilding the graph:

- **Free-flow** — `f = 1.0` (optimistic upper bound).
- **Manual** — an explicit factor, clamped to `[0.25, 1.5]`.
- **Auto** — calibrated from the loaded GPS fixes: the median ratio of observed
  speed to the expected road speed over consecutive fixes (needs ≥ 8 moving
  samples); if that is not available, a time-of-day congestion heuristic is used
  (≈ 0.55× at peak hours, 0.75× at shoulders, 0.95× at night, motorized modes
  only).

The factor is applied by scaling the Dijkstra cutoff and rescaling the resulting
travel times (`time_scale = 1 / f`).

### 5. Snapping the anchors

Each anchor is projected to metric coordinates and snapped to the **nearest road
edge** using a spatial index. The closest point along the edge gives a fraction
`f ∈ [0, 1]`, which seeds the search at both endpoints of that edge with the
appropriate partial travel cost. If the nearest road is farther than the mode's
snap limit (≈ 50 m walking up to 500 m driving), the anchor is rejected.

### 6. Two-cone reachability

Two bounded Dijkstra searches run over the graph, each stopping at the travel
budget:

- **Forward** from A → `d_a(node)` = earliest time to *reach* each node from A.
- **Backward** from B → `d_b(node)` = time still needed to *get from* each node
  to B.

A location is inside the potential path area when the round trip fits the budget:

```
feasible(x)  ⇔  d_a(x) + d_b(x) ≤ K
```

The exact test is done per edge as a lower-envelope of piecewise-linear travel
times so partial edges near the boundary are handled; the production path keeps
whole feasible edges for speed. The 2D union of all feasible edges **is** the
potential path area (PPA).

### 7. Slack (dwell) time

Every feasible location also has a **slack time** — how long the subject could
linger there and still make it to B on time:

```
activity(x) = T − d_a(x) − d_b(x)     ( ≥ A_min across the PPA )
```

This is the value that fills the dwell surface: high near the anchors' shared
"comfortable" middle, dropping to zero at the reachable frontier.

### 8. The dwell surface (H3)

Feasible edges are sampled into **H3 hexagonal cells**. The resolution is chosen
automatically from the reachable extent (aiming for a manageable cell count,
within H3 levels 6–11) or set explicitly. Each edge contributes a few sample
points; a cell's dwell value is the **maximum** `activity(x)` of any sample
falling in it, reported in minutes. The result is a flat polygon layer colored by
dwell minutes — this is part of the Original map view.

### 9. The 3D prism

To give the prism its shape, each feasible edge is lifted to a **height** derived
from the midpoint of its occupiable time window `[t_A + d_a, t_B − d_b]` —
low near A, rising toward B. Original also renders discrete sheets and an
optional illustrative envelope in its focused view. The total drawing height
matches the trajectory's Z scale so the prism aligns with the 3D path.

```
frac = (t − t_A) / (t_B − t_A)             # 0 … 1 along the time budget
z    = z_start + frac · (z_end − z_start)
total_height = max(spatial_extent_deg · 111 000 · 0.5, 1000)   # meters
```

The **Time Slices** option controls how finely this vertical structure is drawn.

::: details Euclidean fallback
When the network path is not used, each slice is the intersection of two circles:
one grown from A with radius `speed · (s/N) · T` and one from B with radius
`speed · (1 − s/N) · T`. The stacked intersections approximate the prism without
road constraints.
:::

### 10. Output

The tool returns up to three GeoJSON layers:

| Layer | Geometry | Key properties |
|-------|----------|----------------|
| **PPA road network** | 3D `LineString` per feasible edge | `activity_sec_min/mid/max` (slack), `forward_sec`, `backward_sec`, `highway`, `color_rgba` |
| **Dwell surface** | H3 `Polygon` | `h3_index`, `dwell_minutes`, `edge_count`, `total_budget_min`, `min_activity_min` |
| **Anchors** | 3D `Point` | `anchor_role` (`start_anchor` / `end_anchor`), `anchor_label`, `_timestamp` |

The road-network layer is subsampled (default ~15 000 segments) before rendering
to keep the browser responsive, and very minor road classes are dropped first so
the visible network stays meaningful.
