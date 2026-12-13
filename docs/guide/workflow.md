# Running an Analysis

Use the right panel to select a tool, configure its inputs and inspect the result. The map stays visible throughout the workflow. The button at the far right of the header hides or shows the panel. Reopening it returns to the same step.

## Try a sample trip

With an empty workspace and the GIS server connected, choose **Try a sample trip**. This adds a simulated 30-minute walk to **Data** and opens **3D Trajectory** with `timestamp` selected. Choose **Run Analysis** to draw the path. Look for a vertical segment where the walker stopped and time kept passing.

You can also open a tool first and choose **Use sample trip** under **Input data**. The sample follows the same auto-save setting as imported data. Remove it from **Data** when you finish.

## Import a dataset

Open **Data** in the header, choose **Upload**, then select **GeoJSON File** or **CSV File**. For CSV, review the coordinate columns before importing. The same data dialog is accessible from the assistant and the empty tool list. See [Preparing Your Data](/guide/data-format) for supported formats.

## Select a tool

Search by name or filter the list by category. Each row shows the tool's output and where it runs.

- Use [3D Trajectory](/tools/trajectory-3d) to inspect paths and stays.
- Use [Space-Time Kernel Density](/tools/stkde) to find concentrations of activity.
- Use [Space-Time Cube](/tools/space-time-cube) to compare counts or exposure across cells and times.

For a [Space-Time Prism](/tools/space-time-prism), open **Start Prism Explorer** at the lower left of an empty map, or **Prism Explorer** in the layer legend. The explorer uses a pair of anchors and shares the right panel with the other tools.

When a tool requires an unavailable server, its row shows the reason. Choose **Check connection** to open **Settings**, then **Check again** after the server is available. Your search and category stay selected.

**Settings** also contains the default map style, color scheme and auto-save switch. Expand **Advanced settings** for the upload warning, debug mode and performance metrics.

## Configure and run

1. Choose the input dataset. Check the **Datetime Column** suggested from the field names. For tracks from several people, choose an ID column to keep their paths separate. In Space-Time Cube, choose what each cube should show.
2. Review **Optional settings** or leave the defaults in place. Expand **Grid and time** to change cell size or time slices, or **Map display** to adjust axes and ground layers. A cell size of **0** requests automatic sizing. Indented settings belong to the control above them. For example, turning on the 3D axes reveals the time label interval. In 3D Trajectory, turn on **Visualize Stay Points** to mark stops, then expand **Stay detection** directly below it to adjust the thresholds. Collapsing a group preserves your edits.
3. Choose **Run Analysis**. A running server request shows elapsed time. **Cancel request** returns to configuration. Work already accepted by the server may finish there.

## Save and reuse a preset

Choose **Save as preset** in Configure, in Results, or in Prism Explorer with **Network + Hull** selected. Give the settings a name, then choose it under **Presets** in the same tool whenever you want to reuse them. Review the filled-in form and choose **Run Analysis** or **Start Building** when ready.

Open **My Presets** from the tool list to edit any saved preset in its analysis form. **Update preset** saves the edited settings and name. **Save as new preset** creates a separate preset. Saved presets are available in the same browser after a reload and in the desktop app across launches.

Presets can remember preferred columns, such as a datetime or user ID column. Compatible columns are selected automatically. When a preferred column needs review, choose its counterpart or skip that optional input. Select the analysis dataset and any environment dataset for the current run. Prism presets carry travel and time-slice settings, while the anchors, research boundary, and road source come from the current analysis.

## Inspect the result

The Results step shows feature counts, processing time, output datasets and any warnings. The first result appears on the map automatically. When layers already exist, choose **Append to existing map** to keep them or **Overwrite previous map** to replace them.

Use **Locate** to frame the displayed result and **Export GeoJSON** to download its outputs. Expand **Configuration** to review the submitted settings. Choose **Edit settings** to change a parameter and run again, or **New Analysis** to return to the tool list. **Workflow History** can rerun a previous analysis while its dataset and execution mode are available.

Use the [map controls and legend](/guide/map-controls) to tilt the view, animate temporal layers and inspect individual features.
