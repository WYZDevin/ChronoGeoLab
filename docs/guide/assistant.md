# AI Assistant preview

The assistant uses a configured model to choose a GIS tool and prepare its parameters for review. It can prepare 3D trajectories and stay points, smoothed space-time density, space-time cubes of point counts, person-minutes, unique individuals or dynamic exposure, and road-network prisms. Every analysis needs the Flask GIS backend.

## Try a space-time prism

1. With a configured model, ask “Build a walking prism with at least 2 minutes at a stop and 7 time slices.” The prism is available with an empty data workspace.
2. Approve the planning request and review the proposed settings. Choose **Open Prism Explorer** to apply them. The explorer uses any points already selected on the map. Fill any empty anchor slots and provide local times for picks that have none.
3. Check the travel mode, time budget and road source. Edit the settings if needed, then choose **Start Building**. The anchor coordinates, times and any road data go to the GIS backend at this step. Use **Export prism GeoJSON** in the result panel to save the analysis. See [Space-Time Prism](/tools/space-time-prism).

## Try dynamic exposure

Load the two sample files `python/examples/tracks.csv` and `python/examples/hourly.geojson` and select the tracks for analysis. Ask for dynamic PM2.5 exposure with a 15-minute strict gap limit. Review **Cube measure** and the grouping field. A single-person study without a grouping field needs explicit confirmation. Choose the environmental dataset and `pm25_ug_m3` locally and set a threshold of 10. Click **Run analysis** to review pooled and individual results.

The planner receives the question, anonymous field roles of the selected trajectory and previous settings. The environmental grid and field binding stay out of the model request. The GIS service receives the trajectory, indicator name and matched readings. For direct programmatic calls, see [Python, Jupyter and MCP](python-mcp.md).

## Try a trajectory

1. Open **AI Assistant** in the header and select **Open data sources**. Upload a point GeoJSON or a CSV with coordinates and timestamps. Close the dialog and choose the dataset in the panel. Files with the same name are numbered separately.
2. With a configured model, enter “Visualize the data in 3D,” “Show smoothed hotspots over time,” or “Count points in a space-time cube.” Inspect **What the model receives**, approve the destination and click **Prepare plan**. The model chooses among the available tools. **3D path** and **Path + stays** remain available as manual presets.
3. Check the proposed tool and timestamp column. For a trajectory, leave the stay label blank to use [Trackintel sliding detection](/tools/trajectory-3d-algorithm#gps-sliding-window). Review the departure distance (100 m by default) and turn on **Include last stay** to retain a qualifying stop at the end of each track without a recorded departure. For density or point counts, review cell size and time slicing. When the assistant asks for clarification, edit the question and resubmit it.
4. Review the minimum stay and maximum gap in **minutes**. Exactly 10 minutes counts at a 10-minute minimum. Press **Run analysis** to submit the selected data and any active research area to the GIS backend. A proposal alone has no map effect.
5. Ask “把最短停留时间改为 10 分钟” or choose **Edit last settings**. Review the changes and run again. The new layers replace the last assistant result. **Locate** centers the map. **Undo last run** restores one previous result. **Start new analysis** keeps the current layers and starts a separate result.

For a reproducible example in a source checkout, upload `app/front-end/e2e/fixtures/midnight-stays.geojson`. Select `timestamp`, `user_id` and `stay_label`, with 2D projection and a 15-minute maximum gap. The 16 synthetic points form two tracks. Minimum durations of 5, 10 and 20 minutes yield 3, 2 and 0 stays respectively. The 2D projection does not double the point count.

For the same data, clear **Stay label** and keep the 5-minute minimum. The
default GPS settings yield 7 stays. With a departure distance of 150 m the
result is 4 stays, or 5 with **Include last stay** enabled.

## Use a personal OpenRouter key

Click **OpenRouter key** in the top bar or **Settings → OpenRouter API key**. Both shortcuts open the assistant, select the personal connection and focus the password field, even before you upload data. You can also open the app with `?assistant=openrouter`. Keep the key itself out of the URL.

For local development, run `./dev.sh` and open the OpenRouter setup URL it prints. The desktop bundle opens its own local UI and GIS backend when launched. Both setups accept personal keys without HTTPS or extra configuration. For remote development, forward the Vite port to localhost on the machine running your browser. A server-managed connection can also be switched to **My OpenRouter key** under **Connection**.

1. Create a [key in OpenRouter](https://openrouter.ai/settings/keys) and paste it into **OpenRouter API key**. Check the displayed GIS backend address before entering a secret. Use a trusted local or HTTPS deployment.
2. Keep [google/gemini-3.1-flash-lite](https://openrouter.ai/google/gemini-3.1-flash-lite) or enter a [tool-capable model ID](https://openrouter.ai/models?supported_parameters=tools) in `provider/model` format. The model must support required function calls. OpenRouter routes requests to compatible providers.
3. **Done** collapses the settings. Entering the key and editing the model make no OpenRouter calls. Approve the selected destination and click **Prepare plan** to use it. Changing a credential, model or question clears approval. Each request may incur charges on the selected account.
4. The app saves a complete personal key on this device. Development uses your browser's local storage for the current address. The desktop app uses the current user's app data directory, so a restart can change the local port and still restore the key. The saved key is protected by your browser or OS profile permissions. Use **Clear key** to remove it. The separate assistant access token stays in memory.

An approved planning request sends the personal key to the displayed Flask server. Flask forwards it to the fixed OpenRouter HTTPS endpoint in the authorization header. The GIS planning endpoint does not retain it. Ensure reverse proxies and observability services redact `X-OpenRouter-Key` and `Authorization` headers. The optional **Assistant access token** protects your GIS server and is separate from your OpenRouter key.

## Server configuration

| Setting | Behavior |
| --- | --- |
| `CGL_AI_ENABLED` unset or `personal` | Allow personal OpenRouter keys. Server-managed credentials stay inactive. |
| `CGL_AI_ENABLED=1` | Also enable the configured server connection. |
| `CGL_AI_ENABLED=0` | Disable all model calls. Local presets remain available. |
| `OPENROUTER_MODEL` | Choose the initial personal model and the model used by a managed OpenRouter key. |
| `OPENROUTER_API_KEY` | Supply an optional shared server key through your secret manager. Keep this and other secrets out of all `VITE_` variables. |

To use a shared OpenRouter account, set `CGL_AI_ENABLED=1`, provide `OPENROUTER_API_KEY` on the backend and leave `CGL_AI_BASE_URL` empty. Users can select the server connection without receiving the server key. Only personal keys allow overriding the model in the browser.

For another Chat Completions-compatible server, set `CGL_AI_ENABLED=1`, `CGL_AI_BASE_URL` (the API path before `/chat/completions`), `CGL_AI_MODEL` and, for a hosted endpoint, `CGL_AI_API_KEY`. An explicit alternative base takes precedence for the server connection. Personal keys always go to OpenRouter.

Export settings in the shell that launches `./dev.sh`, or put them in the repository's untracked `.env` for Compose and recreate the backend. For Docker, proxies and remote clients, set a random `CGL_AI_ACCESS_TOKEN` on the backend and enter it separately in the panel. Loopback browser origins on port 5173 and same-origin local deployments work by default. Add other exact browser origins to `CGL_AI_ORIGINS`, separated by commas. Use HTTPS for remote deployments and restrict access to the backend. A worker accepts 10 valid planning requests per minute. Each question is limited to 2,000 characters. Trajectory and grid plans describe one point dataset with 1–128 fields. Prism-only requests can omit the dataset.

## Data and recovery

- The model receives your question verbatim after trimming, anonymous column references with coarse types and roles, and the last confirmed settings for this analysis. A fixed tool schema and instructions accompany the request. File names, actual column names, sample values, coordinates, map images and result rows are excluded from the generated context. Anything you type can still be sent, including personal details. Review the question before consenting.
- The panel keeps planning state in memory. Changing data or research area starts a separate analysis and clears the previous undo step. Assistant routes do not store conversations. Your provider may have its own retention policy. Existing basemap and GIS network behavior still applies.
- **Cancel** stops waiting and prevents a late result from changing the map. A request already received by the model or GIS service may continue. Failed or invalid plans leave the current map intact. If you edited an assistant layer, start a new analysis to preserve the edit.
- If planning is unavailable, check the server variables, access token, allowed origin and model tool support. Restart Flask after changing settings and click **Refresh model**. Timeouts or malformed tool responses can be retried. A rate limit requires waiting a minute.
- To disable model access set `CGL_AI_ENABLED=0` and restart the backend. **Analysis tools** returns to the usual manual workflow.

## Developer checks

In `app/front-end` run `npm test` and `npx playwright test e2e/assistant.spec.ts`. The browser tests intercept model planning and run the real GIS API, including both passes of dynamic exposure. Backend tests use a simulated provider. In `app/back-end` run `uv run python -m pytest tests/` and `uv run python -m tests.assistant_eval` to validate the bilingual evaluation fixtures offline. To measure a configured model, the separate `--live` flag sends 36 synthetic questions per round to the configured provider. Review the provider and cost first. Use `--limit 1` for one question or `--rounds 3` for the full evaluation. Offline checks do not establish model accuracy.
