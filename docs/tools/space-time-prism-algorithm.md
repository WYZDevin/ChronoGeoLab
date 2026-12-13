# Space-Time Prism algorithm

**Network + Hull** computes continuous arrival and departure windows on a directed road network. The browser builds the 3D envelope from time slices of those road intervals.

## Road data and anchors

The time budget `T` is the interval between the earlier anchor A and the later anchor B. A requested minimum stay `h` leaves `T − h` seconds for travel. The solver accepts two distinct times up to 120 minutes apart and requires both anchors inside any active research area.

The backend uses supplied WGS84 roads or bounds an OpenStreetMap request around both anchor picks. The bound includes the maximum snap distance and possible detours after snapping. It intersects the download bounds with the active research area and checks the mode's area limit before requesting roads. Supplied road bounds are checked after research-area filtering.

For requests within the area limit, the backend maintains an expandable OSM
road cache in memory and on disk. It records the exact geographic rectangles
successfully queried for each mode and road-attribute schema, including
successful empty responses.

- **Full coverage:** reuse cached roads, even when coverage spans several prior
  downloads; no Overpass request is needed.
- **Partial coverage:** subtract the cached union from the requested box,
  query only the missing rectangles in one Overpass request, and add them to
  the cache.
- **No coverage:** download the requested box normally.

Returned roads are whole OSM ways intersecting the requested extent. Duplicate
way IDs from overlapping downloads are removed, preferring more recently
retrieved coverage. A failed or partial Overpass response does not establish
coverage; if any required rectangle cannot be downloaded, the tool does not
compute a prism on the incomplete network. Cached coverage does not expire by
default; it remains reusable until removed or evicted under the disk capacity
limit. An automatic refresh age can be enabled explicitly (see
[deployment](/reference/deployment#persistent-openstreetmap-cache)).
The run warnings include OSM snapshot timestamps when supplied by Overpass,
retrieval dates and a road-content fingerprint. Incremental mosaics may combine
different OSM snapshots; these records describe the inputs, not a guarantee of
historical repeatability after data refresh or eviction. For exact research
reproduction, preserve and reuse a fixed road dataset.

## Directed travel and time windows

The road graph uses a local metric projection. Each adjacent pair of road vertices forms an edge. Junctions connect at shared vertices. The solver snaps A and B to usable edges and splits those edges at the snap positions, including when both anchors fall on the same edge. Snap distances are recorded separately. The full time budget runs from the first snap to the second.

Edge costs account for the selected profile, supported access restrictions, one-way and roundabout rules, directional speed limits and the chosen speed adjustment. Transit uses a fixed road-speed proxy. The graph assumes static costs for the duration of the trip.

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
A road can contribute two separate intervals. Network length counts each retained road interval once. The resulting lines and any isolated points form the potential network area (PNA).

For example, at 1 m/s with a 600 s budget, a 400 m route leaves 200 s
for a detour and activity. A two-way dead end at its midpoint is reachable
up to 100 m. Requiring 120 s of activity reduces that distance to 40 m,
giving 440 m of reachable roads including the main route.

## Time slices and 3D hull

At each sampled instant `t`, the viewer takes the portions of every feasible road where `E(s) ≤ t ≤ L(s)`. It computes a 2D convex hull of the clipped endpoints and isolated points. Intermediate samples smooth the envelope. The renderer resamples nondegenerate outlines along 48 rays and connects successive rings with triangles, closing the ends at the snapped anchors. If all slices have zero area, it displays road time windows or a stationary point.

A hull can span disconnected streets or a river. Reachable length, activity times and exported geometry come from the actual road intervals. Exported dwell time at each endpoint is latest departure minus earliest arrival, in seconds.

## Road detail

Driving and transit views use one selection for the ground, 3D roads and
playback. The viewer keeps segments along fastest routes and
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
