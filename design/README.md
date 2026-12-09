# ChronoGeoLab UI research and color audit

Research reviewed December 8, 2026, against application revision `56b3d7f`. The [design guide](../DESIGN.md) defines the desktop workspace. The [interactive example](index.html) illustrates a Classic space-time prism with fictional anchors in Toronto. Keep this directory together and open `index.html` in a browser.

## How AI assistants can follow the existing design

Give assistants exact colors and sizes, point them to the components in use, and ask them to demonstrate failure states. A screenshot of a successful tool selection leaves two questions open. Which button variants can the assistant reuse? What can a researcher still inspect when the backend goes offline?

| Source | Practice | Application to ChronoGeoLab |
| --- | --- | --- |
| [Storybook 11, released December 1 and updated December 4, 2026](https://storybook.js.org/blog/storybook-11) | Inspect component APIs and examples, capture multiple states, run browser tests and review affected views together. | Start with the existing Vitest and Playwright setup and the review scenarios below. Consider Storybook when multiple tools need shared, isolated examples. |
| [Wei and Maalej, DesignSpecs, November 13 preprint](https://arxiv.org/abs/2611.17713) | The authors found 36,906 qualifying DESIGN.md files with 17,240 unique contents. The dataset documents adoption. It does not measure improvements in visual quality. | Pair a machine-readable specification with human visual review and task-based testing. Passing the format check establishes only part of the evidence. |
| [Vercel product design team, June 25](https://vercel.com/blog/teaching-agents-product-design-at-vercel) | Record why the team chose an interaction and direct contributors to relevant rules and examples. | Keep the entry point in AGENTS.md. Explain why basemap changes preserve the order of the color ramp and why cancellation preserves the previous result. |
| [Google Labs DESIGN.md](https://github.com/google-labs-code/design.md) and [format specification](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md) | Define values and references in YAML. Explain intended use and exceptions in prose. The specification is labeled alpha. | Name primary actions, muted text, selection, danger and geographic objects separately. Keep the schema small and preserve the existing runtime CSS and layer descriptors. |
| [Figma file structure](https://developers.figma.com/docs/figma-mcp-server/structure-figma-file/) and [shadcn project context](https://ui.shadcn.com/docs/skills) | Connect design components, variables and layout constraints to code. Inspect the props available in the project. | Start with `components/ui`. The project has `Select`, `Switch` and `Dialog`, but no shared `Input`. If a Figma library becomes available, map it with Code Connect. |
| [OpenAI frontend examples, March 20](https://developers.openai.com/blog/designing-delightful-frontends-with-gpt-5-4) and [frontend guidance](https://developers.openai.com/api/docs/guides/frontend-prompt/) | Provide visual references, hierarchy and product constraints. | Use the [trajectory result](../docs/public/getting-started/visualized-trajectory.png) and [prism result](../docs/public/getting-started/stp-result.png) to explain the task, then check the current application. Keep the map prominent and avoid repeated introductory cards. |

Two GIS references informed the proposal. [Esri Calcite Shell](https://developers.arcgis.com/calcite-design-system/components/shell/) assigns the map, panels and tools to predictable regions and calls for explicit management of panels on small screens. [Esri's color ramp guide](https://developers.arcgis.com/javascript/latest/visualization/best-practices/choosing-a-color-ramp/) considers data meaning, basemap brightness and classification together. The dimensions below are specific to this proposal.

### Example task for an AI coding assistant

> Read AGENTS.md, DESIGN.md, ToolSelector, Button and the execution resolver. Change only the tool list. Preserve search, recent tools, execution policy and selection callbacks. Make each row a keyboard-accessible button. Show available tools, offline tools, empty search results and long names using consistent row sizing. Keep offline explanations readable and preserve filters on reconnect. Identify reused components and explain new styles. Show screenshots at 1440, 1280 and 1024 px. Check Tab, Enter and focus restoration. Report any untested states.

## Visual audit of revision 56b3d7f

The blue-to-indigo header groups branding and global actions. White surfaces and pale gray dividers leave room for detailed maps. Teal, blue, orange, red and magenta already carry analytical meaning. The main inconsistencies are the different colors used for the same action and the competition for space among the legend, timeline and toolbars.

### Rendered colors

The audit sampled computed styles from the development app in Chromium using an sRGB canvas. Hex values approximate the active Tailwind 4 OKLCH colors. API calls and external tiles were blocked to inspect the offline first screen. Layer colors were checked against the renderer and project screenshots. Live tiles and satellite imagery were outside the pixel measurements.

Source paths below start in [frontend src](../app/front-end/src/).

| Area and source | Baseline behavior | Recommendation |
| --- | --- | --- |
| Header in `App.tsx` | White title over `blue-600 #155DFC → indigo-800 #372AAC`. Some headings and workflow areas repeat a pale version. | Keep one gradient in the header. Use typography, spacing and dividers inside the workspace. |
| Surfaces in `index.css` | White background `#FFFFFF`, sidebar `#F9FAFB`, secondary surface `#F3F4F6`, dividers `#E5E7EB` and foreground `#030712`. | Keep readings on white. Group content with pale gray. Give essential field outlines a stronger color than decorative dividers. |
| `components/ui/button.tsx`, workflow and assistant | The default button is `#101828`, step and playback controls use `#155DFC`, and the assistant uses `#4F39F6` to run an analysis. | Use dark navy for text, a shared blue for primary actions and indigo for AI attribution. |
| `workflow-stepper.tsx` and `map-legend.tsx` | A white check sits on `#00C950`. Some labels use `#99A1AF` or font sizes of 9–11 px. | Use a dark green check with a text label. Start legend text at 12 px. Give selection, completion and visibility distinct cues. |
| `index.css` and `ui/badge.tsx` | HSL and OKLCH declarations overlap. In the light theme, the destructive foreground and background both resolve to `#E7000B`. The destructive badge uses both variables. The button specifies white text separately. | Use white text for filled destructive controls. Remove superseded variables after verifying their use and preserve theme mappings. |
| `assistant/` and `toolbox/` | The assistant combines slate, indigo and teal. Tool cards use gray, colored category labels, emoji and shadows. Disabled cards drop to 50% opacity. | Use common neutral colors and line icons. Preserve the contrast of offline explanations and offer a recovery action at the top of the panel. |

**Audit scope.** A static scan of `App.tsx` and `components/**/*.tsx` covered 42 files. It found 71 `<Button>`, 44 native `<button>`, 61 `<input>` and 27 native `<select>` opening tags. Explicit 9, 10 and 11 px text sizes occurred 1, 16 and 2 times respectively. Loops can render a different number of elements on screen. Native controls remain appropriate where their behavior fits the task.

### Contrast and map width

| Baseline foreground / background | Baseline ratio | Design pairing | Design ratio |
| --- | ---: | --- | ---: |
| Light gray `#99A1AF` / white | 2.60:1 | Secondary text `#4A5565` / white | 7.56:1 |
| White check / bright green `#00C950` | 2.22:1 | Dark green check `#008236` / white | 4.95:1 |
| White text / blue `#155DFC` | 5.25:1 | Unchanged | 5.25:1 |
| Destructive badge with identical colors | 1.00:1 | White text / `#C10007` | 6.42:1 |

The ratios use relative luminance for opaque colors. Check overlays against the actual map as well. [WCAG 2.2](https://www.w3.org/TR/WCAG22/) specifies AA minimums of 4.5:1 for ordinary text, 3:1 for large text and 3:1 for visual information needed to identify controls or their states. Decorative dividers serve a different purpose. Disabled controls have exceptions, but people still need to read why a service is offline.

| Desktop viewport | Baseline map width with panel open | Implemented map width | Change |
| ---: | ---: | ---: | --- |
| 1440 px | 840 px | 1037 px | +197 px |
| 1280 px | 680 px | 920 px | +240 px |
| 1024 px | 424 px | 688 px | +264 px |

At the audited revision, the right panel was 600 px wide. The workspace used `100vh - 60px` and the map used `innerHeight - 80`. At a desktop height of 900 px the header measured 64 px and the document reached 904 px. When the viewport narrowed from 1440 to 1280 px, the container shrank to 680 px while the first canvas retained a layout width of 840 px. The desktop implementation measures the map container with a ResizeObserver. The workspace browser tests check the map, both canvases and a projected anchor at all three desktop widths and when the panel closes.

### Where the map gets its colors

| Layer | Current encoding and source | Constraint |
| --- | --- | --- |
| Trajectories and stays | `deck-adapter.tsx` and `layer-factory.ts` use per-segment `color_rgba` where available. Ordinary trajectories fall back to `#6C757D`. The backend can assign colors per user. | Keep each user consistent across map, legend and ground projection. Preserve colors when hiding, searching or sorting users. |
| Prisms | `services/prism-geometry.ts` uses teal `#00847B` and blue `#275EC3` for the lower and upper time boundaries. Classic surfaces are translucent, with orange and purple for the two explanatory cones. Anchor rows use a red A and a blue B. | Retain letters, times, line styles and the vertical time axis. A network hull can extend across inaccessible blocks. |
| STKDE | In `utils/constants.tsx` and `deck-adapter.tsx`, the 90%, 95% and 99% levels use `#FFC107`, `#FF5733` and `#DC267F` at opacities of 0.6, 0.8 and 0.3 respectively. Ground density runs from pale orange to deep red. | Label each confidence level separately. Give ground density its own continuous ramp. |
| Space-time cube | `services/backend-normalizer.ts` maps counts from `#EDF8FB` to `#006D2C` and exposure from `#2166AC` to `#B2182B`. | Preserve the exposure direction and show units. A central color alone establishes neither a zero point nor a safety threshold. |

`services/color-schemes.ts` contains eight sequential, five diverging and five categorical schemes. `map-legend.tsx` provides six presets. Templates and the normalizer also define overlapping ramps. Verify the active layer descriptor, field domain, opacity and accessor before inferring a default from a template.

## Rollout and acceptance checks

1. **Shared controls.** Use [DESIGN.md](../DESIGN.md) to address destructive foregrounds, secondary text and focus. Start with tool selection, one numeric field and offline feedback. Test keyboard access, long field names and recovery.
2. **Workspace.** Document entry and return paths for tools, data, the assistant and prisms. Preserve existing mode restrictions. Resize the map with its container and check selected points before and after panel changes.
3. **Layer colors.** Use fixed examples to compare all three basemaps, continuous and classified values, missing data, hidden layers and user filtering. Preserve colors, fields, times and export semantics for existing results. Keep each migration independently reversible.

| Scenario | Expected behavior |
| --- | --- |
| Empty project → import → invalid time column → correction | Identify the affected row or field, show a next step and keep other selections. |
| Select a tool → disconnect → reconnect → long calculation → cancel | Avoid invented progress percentages and silent execution changes. Retain the previous result. |
| Trajectory → pin → prism → change time → collapse panel | Explain incompatible modes. Keep anchors, legend, playback and attribution clear of one another. |
| Assistant proposal → review fields and parameters → cancel or confirm | Show what will be sent and what changed. Wait for confirmation before execution and preserve a manual path after failure. |
| Desktop widths, 200% zoom, keyboard and reduced motion | Avoid page-level horizontal scrolling. Keep focus visible, offer alternatives to dragging and make legend labels understandable without color. |

Use these scenarios when reviewing desktop changes. The interactive example focuses on Classic prisms and component states. It uses a schematic street map and local calculations, with no connection to the analysis API, model services or live tiles.

## Review the proposal locally

- From the repository root, run `npx @google/design.md@0.4.0 lint DESIGN.md` to check structure and references. The first run may download the tool. No project dependency is required. Check type and color against rendered backgrounds as well.
- Open `design/index.html` and choose **Design guide** to inspect swatches and component states. Switch between light and dark basemaps and between 2D and 3D. Select **Single slice** and play or step through the timeline with arrow keys. Use the eye buttons to toggle layers.
- Under **Parameters**, enter 2 km/h. A warning should explain why the time budget is insufficient, and the last result should remain available. At 6 km/h, maximum activity should be 25 minutes. Changing only the slice count should leave the ground area at 14.25 km².
- In **Preview settings**, simulate an offline backend. Verify that the last view remains available for inspection and export while updates are disabled. **Export view** saves an illustrative SVG. Production GeoJSON export behavior is unchanged.
