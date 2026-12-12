# Map Controls & Pins

Zoom, compass and pins sit at the upper left of the map. The upper right holds the basemap and perspective controls. Along the bottom, the layer legend and time player share space above the scale and attribution.

## Navigation

| Control | Action |
|---------|--------|
| Drag | Pan |
| Scroll | Zoom |
| Right-drag (or Ctrl/Cmd-drag) | Rotate & tilt — reveals the time (Z) axis |
| **+ / −** buttons | Zoom in / out |
| **Compass** button | Reset bearing & pitch to north / top-down |
| **Light / Dark / Satellite** button | Cycle the basemap while keeping the current layers |
| **2D / 3D** buttons | Switch between a top-down view and a tilted view at the same center and zoom |
| **Hide side panel / Show side panel** in the header | Resize the map while keeping the camera and selected anchors in place |

## Pin-point mode

Pin-point mode lets you mark a feature and connect it to the ground. This is
useful when a result is tall in 3D and you want to see the feature's ground
position.

### Drop a pin

1. Click **Pin mode** in the navigation stack. The button gains a blue outline and a short instruction appears beside it.
2. Click a feature (a trajectory point, a cube cell, a prism vertex). A pin drops
   at the feature's elevation with a **stem down to the ground** and a contact
   dot, so you can read its ground position even in a tall 3D scene.

Clicking the empty basemap drops a pin at ground level.

### Remove pins

- **Remove one** — click an existing pin to delete just that pin.
- **Remove all** — click the **✕** button that appears next to the pin button
  while any pins exist.

::: warning Prism is disabled in pin mode
While pin-point mode is active, the [Space-Time Prism](/tools/space-time-prism)
explorer is disabled (entering pin mode closes it, and the *Start Prism Explorer*
button is hidden). Turn pin mode off to use the prism again.
:::

## Time player

Classic, Network-based and Network + Hull have a player in **Prism Explorer**.
Choose **Display → Single slice** to scrub or play the sampled times.

When a result contains temporal data (3D Trajectory, STKDE, Original prisms or a Space-Time Cube with multiple slices), a player
appears at the lower right of the map. It shows the displayed time, range and time zone, or the aligned day and time for aligned trajectories.

- **Play / Pause** — animate through time.
- **Playback time** — drag the slider or focus it and use the arrow keys to scrub.
- **Speed** — 0.25× … 8×.
- **Mode** — choose *Cumulative* to reveal the path up to the displayed time or *Slice* to isolate the current interval.
- **Loop** — repeat the animation.

For a **Space-Time Cube**, each step selects one time slice. The player shows
the slice's UTC range or indicates an empty slice. *Cumulative* includes earlier
slices. *Slice* isolates one interval, including at the end of playback. The 3D
path follows the same slice boundaries. The ground projection always summarizes
the full period. **Reset** restores the entire stack.

When you append cubes, the visible cube with the most slices sets the player
steps. Each stack follows the same fraction of its own timeline. If the stacks
cover different dates, the displayed range applies to the stack setting the steps.

### Trajectory time window

Open **Time window** in the player after running **3D Trajectory**. Enter a
start and end, then choose **Apply window**. Use calendar date and time in
UTC for ordinary trajectories. With **Align Users by First Day (UTC)**, use
the aligned day number and UTC time of day. If several trajectory results
are on the map, select the result to filter.

The player scrubs and plays within the selected interval. The 3D path and
ground projection are clipped at both boundaries. A stay marker is visible
when its interval overlaps the window, and its tooltip gives the full stay
times. **Reset** shows the whole selected window. **Clear window** restores
the full timeline.

## Legend

Choose **Layers** at the lower left to expand or collapse the legend. On a narrower desktop map, the legend starts collapsed when playback is available. Each row has a symbol, a layer name and a visibility button. Layers with a color field and numeric domain also show the encoded range.

- Use the **eye** to show or hide a layer.
- Use the row's **chevron** to adjust opacity, color or thickness where supported, or choose **Export GeoJSON**.
- For grouped trajectories, expand the user list to search by ID or change visibility for an individual path.

### What an export contains

Exports are meant for further analysis in ArcGIS, QGIS, or Python
(GeoPandas) — not for re-creating the 3D scene — so the file differs from
what is drawn on the map:

- **Geometry is flat 2D WGS84.** The map lifts vertices to a synthetic
  *time = altitude* z; the export strips it. Time is exported as attributes
  instead: `timestamp_ms` (epoch milliseconds) and `time_iso` (ISO 8601).
- **Only analysis attributes are kept** — densities, counts, dwell/activity
  times, travel times, durations, and your original input columns. Renderer
  fields (extrusion heights, normalized time fractions, per-feature colors)
  are removed, as are list-valued fields that cannot live in an attribute
  table.
- Internal names are exported as plain ones, e.g. `_user_id` → `user_id`,
  `_confidence` → `confidence_level`, `_ppa_total_area_km2` → `ppa_area_km2`.
- The collection carries `name`, `dataset_type`, `tool`, and `exported_at`
  as top-level members for provenance (readers that don't know them ignore
  them).

**Export prism GeoJSON** in Prism Explorer combines the Classic, Network-based
or Network + Hull result with its settings and time windows. The visual hull
is excluded. Other multi-output analyses
(including the Original prism's roads, dwell surface and anchors)
export **one file per output**, since each output has its own geometry type
and attribute schema — mixed collections do not convert cleanly to feature
classes or GeoDataFrames.

The full rename table lives in the
[Tools overview](/tools/#exporting-results), and each tool's algorithm page
documents its exact per-output fields.
