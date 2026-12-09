# Running an Analysis

Use the right panel to select a tool, configure its inputs and inspect the result. The map stays visible throughout the workflow. The button at the far right of the header hides or shows the panel. Reopening it returns to the same step.

## Import a dataset

Open **Data** in the header, choose **Upload**, then select **GeoJSON File** or **CSV File**. For CSV, review the coordinate columns before importing. The same data dialog is accessible from the assistant and the empty tool list. See [Preparing Your Data](/guide/data-format) for supported formats.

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

## Inspect the result

The Results step shows feature counts, processing time, output datasets and any warnings. The first result appears on the map automatically. When layers already exist, choose **Append to existing map** to keep them or **Overwrite previous map** to replace them.

Use **Locate** to frame the displayed result and **Export GeoJSON** to download its outputs. Expand **Configuration** to review the submitted settings. Choose **Edit settings** to change a parameter and run again, or **New Analysis** to return to the tool list. **Workflow History** can rerun a previous analysis while its dataset and execution mode are available.

Use the [map controls and legend](/guide/map-controls) to tilt the view, animate temporal layers and inspect individual features.
