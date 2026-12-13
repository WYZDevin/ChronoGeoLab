# Map Controls & Pins

Zoom, compass and pins sit at the upper left of the map. The upper right holds **Export HTML**, **Export PNG**, the basemap and perspective controls. Along the bottom, the layer legend and time player share space above the scale and attribution.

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

**Prism Explorer** has a dedicated player for the Network + Hull time slices.
Choose **Display → Single slice** to scrub or play the sampled times.

When a result contains temporal data (3D Trajectory, STKDE or a Space-Time Cube with multiple slices), a player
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

## Share a map as HTML

Arrange the camera, layers and time window, then choose **Export HTML** at the upper right of the map. Send the downloaded `.html` file to a colleague. They can open it directly in a browser, including offline.

The file opens at the saved camera angle and time. Drag to pan, scroll to zoom, or right-drag to rotate and tilt. **Reset view** restores the saved camera. The file includes the basemap image visible at export time, so its coverage and resolution are limited to that view.

The **Legend** opens in the lower left with each layer set to its saved visibility. Use its checkboxes to show or hide layers, including the basemap and any research boundary, pins or anchors. Hover over a visible feature to see its attributes. Trajectory segments show their recorded time, prism road segments show the time windows at both endpoints, and elevated road slices show the slice time.

Under **Map data**, select a dataset to browse its feature attributes and geometry. The table includes all records behind the exported layers, including hidden features and records outside the displayed time window. On browsers without WebGL 2, the file displays the saved map image and the full data table.

## Export a high-resolution image

Choose **Export PNG** at the upper right of the studio map. Select the image dimensions, keep or clear **Include legend**, then choose **Download PNG**. The long edge is 4096 pixels by default, with a 2048 pixel option. The other dimension follows the map's aspect ratio.

The PNG preserves the current camera, time frame, visible layers, pins and anchor letters. The scale bar and basemap credits appear in the image. The studio redraws the map at the selected resolution. Satellite detail depends on the source imagery.

In a downloaded interactive HTML map, use its **Legend** and navigation controls to arrange the view, then choose **Export PNG**. This also works offline. Data layers and annotations render at the selected resolution. The embedded basemap retains the coverage and detail captured when the HTML was created.

## What a GeoJSON export contains

GeoJSON exports contain 2D features for analysis in ArcGIS, QGIS or Python
(GeoPandas).

- **Geometry is flat 2D WGS84.** The map lifts vertices to a synthetic
  *time = altitude* z; the export strips it. Time is exported as attributes
  instead: `timestamp_ms` (epoch milliseconds) and `time_iso` (ISO 8601).
- **Only analysis attributes are kept** — densities, counts, dwell/activity
  times, travel times, durations, and your original input columns. Renderer
  fields (extrusion heights, normalized time fractions, per-feature colors)
  are removed, as are list-valued fields that cannot live in an attribute
  table.
- Internal names are exported as plain ones, e.g. `_user_id` → `user_id`
  and `_confidence` → `confidence_level`.
- The collection carries `name`, `dataset_type`, `tool`, and `exported_at`
  as top-level members for provenance (readers that don't know them ignore
  them).

**Export prism GeoJSON** in Prism Explorer saves all reachable roads, endpoint
time windows, slices and anchors together with settings, summary and warnings.
Other multi-output analyses export one file per output geometry and schema.

The full rename table lives in the
[Tools overview](/tools/#exporting-results), and each tool's algorithm page
documents its exact per-output fields.
