# Running an Analysis

Use the right panel to select a tool, configure its inputs and inspect the result. The map stays visible throughout the workflow. The button at the far right of the header hides or shows the panel. Reopening it returns to the same step.

## Import a dataset

Open **Data** in the header, choose **Upload**, then select **GeoJSON File** or **CSV File**. For CSV, review the coordinate columns before importing. The same data dialog is accessible from the assistant and the empty tool list. See [Preparing Your Data](/guide/data-format) for supported formats.

To back up your datasets, open **Data → Project actions → Export Project**. The JSON file includes all uploaded dataset records, including large GeoJSON files, and which datasets were selected. Use **Load Project** to restore the datasets in another browser. If an older backup is missing the records for a large dataset, re-export it from a browser that still has the data or upload the original GeoJSON again.

## Select a tool

Search by name or filter the list by category. Each row shows the tool's output and where it runs.

- Use [3D Trajectory](/tools/trajectory-3d) to inspect paths and stays.
- Use [Space-Time Kernel Density](/tools/stkde) to find concentrations of activity.
- Use [Space-Time Cube](/tools/space-time-cube) to compare counts or exposure across cells and times.

For a [Space-Time Prism](/tools/space-time-prism), open **Start Prism Explorer** at the lower left of an empty map, or **Prism Explorer** in the layer legend. The explorer uses a pair of anchors and shares the right panel with the other tools.

When a tool requires an unavailable server, its row shows the reason. Choose **Check connection** to open **Settings**, then **Check again** after the server is available. Your search and category stay selected.

## Configure and run

1. Choose the input dataset. Check the **Datetime Column** when the tool uses time. The initial selection comes from the dataset's field names.
2. Set the tool options. Units appear with their labels, and the information buttons describe individual settings. For grid-based tools, a cell size of **0** requests automatic sizing.
3. Choose **Run Analysis**. A running server request shows elapsed time. **Cancel request** returns to configuration. Work already accepted by the server may finish there.

## Choose one person or map a group

In 3D Trajectory, Space-Time Kernel Density or Space-Time Cube, choose the
column identifying each person. Under **Analysis scope**, keep **All IDs**
for the complete dataset or choose **One ID** and pick a value. With more
than 100 IDs, use the search box to find one. The same controls appear under
**Group by** when reviewing an assistant plan.

- **One ID** filters the input before analysis, including the quality preview
  and both exposure requests. The original dataset and environmental grid
  stay intact. Choosing a trip ID limits the run to that trip. For one person
  with several trips, use their person ID and set **Track ID within person**
  for the Cube's duration or exposure measures.
- **All IDs** keeps the existing multi-person maps, time alignment, grid
  measures, reports and exports. Hiding paths in the map legend changes only
  the display. To compare participant groups or repeat analyses in Python,
  see [Group analysis in Python](/guide/python-mcp#group-analysis-in-python).
- Results and workflow history show the selected ID. A rerun restores the
  same selection. A reusable preset remembers the preferred ID column and
  leaves the individual choice to the current dataset. Changing datasets or
  ID columns resets the scope to **All IDs**.

## Save and reuse a preset

Choose **Save as preset** in Configure, in Results, or in Prism Explorer. Give the settings a name, then choose it under **Presets** in the same tool whenever you want to reuse them. Review the filled-in form and choose **Run Analysis** or **Start Building** when ready.

Open **My Presets** from the tool list to edit any saved preset in its analysis form. **Update preset** saves the edited settings and name. **Save as new preset** creates a separate preset. Saved presets are available in the same browser after a reload and in the desktop app across launches.

Presets can remember preferred columns, such as a datetime or user ID column. Compatible columns are selected automatically. When a preferred column needs review, choose its counterpart or skip that optional input. Select the analysis dataset and any environment dataset for the current run. Prism presets carry travel and time-slice settings, while the anchors, research boundary, and road source come from the current analysis.

## Inspect the result

The Results step shows feature counts, processing time, output datasets and any warnings. The first result appears on the map automatically. When layers already exist, choose **Append to existing map** to keep them or **Overwrite previous map** to replace them.

Use **Locate** to frame the displayed result and **Export GeoJSON** to download its outputs. Expand **Configuration** to review the submitted settings. Choose **Edit settings** to change a parameter and run again, or **New Analysis** to return to the tool list. **Workflow History** can rerun a previous analysis while its dataset and execution mode are available.

Use the [map controls and legend](/guide/map-controls) to tilt the view, animate temporal layers and inspect individual features.

Choose **Export HTML** on the map to share the finished view and its layer data in one file. The recipient can open it in a browser while offline.

Choose **Export PNG** to save a high-resolution image of the visible map for a slide or report.
