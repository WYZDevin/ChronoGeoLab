---
version: alpha
name: ChronoGeoLab
description: Map-first workspace for time geography, mobility and exposure research
colors:
  primary: "#155DFC"
  brand-start: "{colors.primary}"
  brand-end: "#372AAC"
  action: "{colors.primary}"
  action-hover: "#1447E6"
  action-pressed: "{colors.brand-end}"
  selected: "#EFF6FF"
  surface: "#FFFFFF"
  canvas: "#F9FAFB"
  subtle: "#F3F4F6"
  ink: "#101828"
  body: "#364153"
  muted: "#4A5565"
  divider: "#E5E7EB"
  control-border: "#7B8799"
  focus: "{colors.action-hover}"
  success: "#008236"
  success-surface: "#F0FDF4"
  warning: "#973C00"
  warning-surface: "#FFFBEB"
  danger: "#C10007"
  danger-surface: "#FEF2F2"
  assistant: "#4F39F6"
  geo:
    early: "#00847B"
    late: "#275EC3"
    anchor-a: "#B91C1C"
    anchor-b: "#1D4ED8"
    trajectory: "#6C757D"
    density-90: "#FFC107"
    density-95: "#FF5733"
    density-99: "#DC267F"
typography:
  title: {fontFamily: "Inter, system-ui, sans-serif", fontSize: 18px, fontWeight: 650, lineHeight: 24px}
  section: {fontFamily: "Inter, system-ui, sans-serif", fontSize: 14px, fontWeight: 600, lineHeight: 20px}
  body: {fontFamily: "Inter, system-ui, sans-serif", fontSize: 14px, fontWeight: 400, lineHeight: 20px}
  label: {fontFamily: "Inter, system-ui, sans-serif", fontSize: 13px, fontWeight: 500, lineHeight: 18px}
  caption: {fontFamily: "Inter, system-ui, sans-serif", fontSize: 12px, fontWeight: 400, lineHeight: 16px}
  metric: {fontFamily: "Inter, system-ui, sans-serif", fontSize: 22px, fontWeight: 600, lineHeight: 28px, fontFeature: "'tnum'"}
rounded:
  small: 4px
  control: 8px
  overlay: 10px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  compact: 32px
  control: 36px
  touch: 44px
  header: 52px
components:
  header-start: {backgroundColor: "{colors.brand-start}", textColor: "{colors.surface}"}
  header-end: {backgroundColor: "{colors.brand-end}", textColor: "{colors.surface}"}
  panel: {backgroundColor: "{colors.canvas}", textColor: "{colors.body}"}
  caption: {backgroundColor: "{colors.subtle}", textColor: "{colors.muted}"}
  divider: {backgroundColor: "{colors.divider}", height: 1px}
  field-outline: {backgroundColor: "{colors.control-border}", width: 1px}
  button-pressed: {backgroundColor: "{colors.action-pressed}", textColor: "{colors.surface}"}
  status-success: {backgroundColor: "{colors.success-surface}", textColor: "{colors.success}"}
  status-warning: {backgroundColor: "{colors.warning-surface}", textColor: "{colors.warning}"}
  status-error: {backgroundColor: "{colors.danger-surface}", textColor: "{colors.danger}"}
  assistant-label: {backgroundColor: "{colors.surface}", textColor: "{colors.assistant}"}
  anchor-a: {backgroundColor: "{colors.geo.anchor-a}", textColor: "{colors.surface}"}
  anchor-b: {backgroundColor: "{colors.geo.anchor-b}", textColor: "{colors.surface}"}
  legend-earliest: {backgroundColor: "{colors.geo.early}"}
  legend-latest: {backgroundColor: "{colors.geo.late}"}
  legend-line: {backgroundColor: "{colors.geo.trajectory}"}
  legend-90: {backgroundColor: "{colors.geo.density-90}"}
  legend-95: {backgroundColor: "{colors.geo.density-95}"}
  legend-99: {backgroundColor: "{colors.geo.density-99}"}
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    height: "{spacing.control}"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.surface}"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
  selected-row:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.action-hover}"
---

# ChronoGeoLab geospatial workspace design guide

**Version 1.0 · Desktop workspace** · [Research, audit and rollout](design/README.md) · [Interactive example](design/index.html)

## Overview

Researchers need to inspect locations, times and uncertainty while adjusting analysis settings. Keep the map, legend and results visible together. Retain the blue-to-indigo header, light panels, map on the left and controls on the right. Preserve the established colors of analysis layers.

Use English by default and allow longer labels to wrap. The desktop application uses these tokens, shared controls and workspace regions. Apply them when revising a module. Follow [AGENTS.md](AGENTS.md) for execution policies, permissions and analysis behavior.

## Colors

- **Brand and actions.** Reserve the horizontal `brand-start` to `brand-end` gradient for the global header. Use white text and a visible pressed state there. Give each task area one filled primary action. For selected rows, combine `selected` with `action-hover` text and a checkmark or border. Use `assistant` to identify AI suggestions and `action` to run analyses.
- **Surfaces.** Use `surface` for readings, forms and opaque map overlays, and `canvas` for secondary areas. Use `ink` for headings and key values, `body` for prose and `muted` for units and instructions. Use `divider` between groups and `control-border` where a field relies on its outline for identification.
- **Status.** Pair a dark green check with success text, an amber warning with its cause, and a red error with a recovery action. Use neutral text for routine server execution. Keep explanations readable when their controls are disabled. Use white text on solid destructive controls and check contrast on tinted backgrounds.
- **Map data.** The `geo.*` colors represent data and markers. The red A identifies an anchor. The blue upper boundary indicates the latest departure. Derive symbols on the map and in the legend from the same layer. Theme changes must preserve data ramps, opacity and user overrides.

## Typography

Prefer locally available Inter with a system sans-serif fallback. No remote font download is necessary. Use the following sizes and line heights in CSS pixels.

| Role | Size / line height | Use |
| --- | --- | --- |
| Title | 18 / 24 | Panel title |
| Section and body | 14 / 20 | Semibold group headings and regular body text |
| Label | 13 / 18 | Form and control labels |
| Caption | 12 / 16 | Minimum size for supporting text and legends |
| Metric | 22 / 28 | A few key results |

Use tabular numerals for times, coordinates and parameters. Keep values with their units, such as `5 km/h` and `2.40 km²`. Distinguish UTC, local time and aligned days explicitly.

## Layout & spacing

| Viewport | Workspace | Behavior |
| --- | --- | --- |
| 1200 px and wider | 52 px header and `clamp(360px, 28vw, 440px)` right panel | The map fills the remaining width. The panel body scrolls between its fixed header and actions. |
| 900–1199 px | 336 px right panel | Wrap long labels, stack numeric fields where needed and move secondary actions to a named menu. |

- Use a two-row grid sized to `100dvh`. Observe the map container and update deck.gl, MapLibre and projected markers when it resizes. Share the measured dimensions across features. Retain the camera center and selection when the panel resizes.
- Space items by 4, 8, 12, 16 or 24 px. Give layer rows at least 36 px and let tool rows grow with their content. Use whitespace and 1 px dividers to separate sections. Avoid nested cards.
- Group navigation at the top left, view and basemap controls at the top right, and the collapsible legend at the bottom left. Reserve space for playback, scale and attribution. As space shrinks, collapse the legend first, then simplify playback. Keep attribution accessible. Suspend map shortcuts while a dialog is open or the user edits a field.
- Share one panel between tools, Prism Explorer and the assistant. Preserve drafts and return positions for each. Keep data access independent of the panel state. Make API keys accessible through Settings and the assistant, preserve direct access, and keep project attribution available from the header.

## Elevation & shape

Use a 4 px radius for small labels, 8 px for fields and buttons, and 10 px for overlays. Reserve fully rounded shapes for anchors, switches and legend dots. Limit shadows to floating controls and overlays. A suitable shadow is `0 2px 8px rgb(16 24 40 / 10%)`. Use Lucide line icons at 16 px in the UI and 18 px on the map, with strokes around 1.75 px. Avoid platform-dependent emoji for tool icons.

## Components

Inspect existing component props first. Define any new variants in the shared component. Paths below are relative to `app/front-end/src/components/`.

| Component and source | Interaction and presentation |
| --- | --- |
| Buttons and icons · `ui/button.tsx`, `ui/tooltip.tsx` | Use 36 px controls, 32 px compact controls. Choose `outline` for secondary actions, `ghost` for tools and `destructive` for removal. Give icon buttons accessible names and tooltips on focus. Expose toggle state with `aria-pressed` and a visual cue. |
| Fields and units · `ui/form.tsx`, `ui/select.tsx`, `ui/switch.tsx` | Keep labels visible and units next to values. Associate errors with `aria-describedby` and `aria-invalid`. Distinguish blank, zero and automatic values. Preserve native number input, range and step behavior. Share borders, line heights and focus styling. |
| Tools and steps · `toolbox/tool-selector.tsx`, `workflow/workflow-stepper.tsx` | Each tool gets one button row with an icon, name, short output description and execution location. Show the heading, search and filters once. Mark the current step with `aria-current="step"`. Allow navigation back to reachable steps. Preserve Select Tool → Configure → Results and the separate Prism Explorer entry. |
| Job feedback · `custom-components/backend-progress.tsx`, `workflow/steps/` | Offer import or sample data in empty states. Use the capability resolver to disable unavailable runs and point to Settings. Prevent duplicate submissions. Use indeterminate progress for unknown durations. Offer cancellation only when supported. Preserve inputs and prior results on failure. After success, let users locate results, review warnings and export. |
| Legend and layers · `map-legend.tsx` | Order each row by symbol, name, unit or interval, visibility, then more actions. Separate visibility from selection. Support search for large user lists. Show ranges for continuous values, breaks for classes and names for categories. Distinguish missing data from zero. Update the legend and map together. |
| Time and view · `map-controls.tsx`, `trajectory-time-window-controls.tsx` | Show the range, current time, time zone, mode and playback state. Support arrow keys, clicks or time entry. Hide playback for static cubes. Classic prisms use their own single-slice controls. Camera and vertical scale adjustments affect display only. |
| Prisms · `prism-anchor-row.tsx`, `prism-model-controls.tsx` | Show letters and times for A and B. Offset overlapping labels with leader lines. Separate parameters that require a new run from immediate display options. Explain how to leave pin mode before opening Prism Explorer. Show road detail, slices and cones only for applicable models. |
| Assistant and dialogs · `assistant/plan-review.tsx`, `ui/dialog.tsx` | Distinguish local presets from model planning. Explain what will be sent and show consent status. Let users review fields, units and changes before running. Give dialogs a title and description. Escape closes the dialog and returns focus to its trigger. Preserve layers after cancellation or failure. |

## Map semantics

| Data | Encoding | Review |
| --- | --- | --- |
| Multiple trajectories and stays | Use categorical colors, user IDs and distinct line and point symbols. | Preserve `color_rgba` and existing fallbacks. Highlight selection with an outline while retaining the path color. |
| Classic and network prisms | Teal shows earliest arrival and blue shows latest departure. Use a dashed or hatched ground projection. Z represents time. | Match A/B markers to the legend. A convex hull is a visual aid that may include inaccessible areas. Omit it from road exports. |
| Density, counts and exposure | Use sequential ramps for density and counts. Label endpoints, fields and units. List confidence levels separately. | Use a diverging midpoint only with a defined reference. Preserve the direction of the exposure ramp. Give missing values a separate symbol and test them independently of zero. |
| Light, dark and imagery basemaps | Use darker outlines on light backgrounds, lighter halos on dark backgrounds and dual outlines over busy imagery. | Keep panel themes independent of the basemap. Check labels, translucent surfaces and overlapping lines with the same camera and data. Provide a keyboard-accessible numeric summary. |

## Motion & accessibility

Allow 120 ms for hover and press feedback and 180 ms for panel transitions. Respect reduced motion, avoid flashing and let users control analysis and playback. Aim for at least 4.5:1 contrast for normal text and 3:1 for essential icons and control boundaries. Use a 2 px `focus` ring with a 2 px gap and a white halo on busy backgrounds. Aim for 32 px targets in dense controls. Keep focused items clear of sticky actions.

## Review

1. Identify the task, entry point and data. Read the existing components, `src/index.css` and relevant rendering code. Reuse the named roles above. Explain why a new control needs a new variant.
2. Show default, focused and disabled states plus at least one difficult case, such as long names, a narrow window, missing data or an offline backend. Include loading, cancellation, failure and success where relevant.
3. Check desktop widths of 1440, 1280 and 1024 px and review text at 200% zoom. Tab to the main action. Test Enter, Escape, focus restoration and alternatives to dragging. Review UI and canvas separately using fixed sample data, camera and time. Avoid strict pixel comparisons against changing online tiles.
4. Run the relevant project checks. Record screenshots, untested states and exceptions. Limit each change to the requested UI and preserve computations, execution policy and export behavior.
