<div align="center">

# ChronoGeoLab

**An open toolkit for time‑geographic visualization, space‑time analysis, and mobility‑based exposure research.**

Upload trajectory data, run space‑time analyses locally, and explore the results on an interactive 3D map — no coding required.

[![Documentation](https://img.shields.io/badge/docs-online-2563eb)](https://wyzdevin.github.io/ChronoGeoLab/)
[![License: MIT](https://img.shields.io/badge/license-MIT-eab308.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.0.1-16a34a)](https://github.com/WYZDevin/ChronoGeoLab/releases)
[![Built with deck.gl](https://img.shields.io/badge/built%20with-deck.gl-000000)](https://deck.gl/)

📖 [Documentation](https://wyzdevin.github.io/ChronoGeoLab/) · 🚀 [Getting Started](https://wyzdevin.github.io/ChronoGeoLab/guide/getting-started) · 🧭 [Tools](https://wyzdevin.github.io/ChronoGeoLab/tools/)

English | [简体中文](README.zh-CN.md)

<img src="docs/public/screenshots/3d-trajectory.png" alt="A 3D space-time trajectory rendered in ChronoGeoLab" width="90%">

</div>

---

## What is ChronoGeoLab?

ChronoGeoLab turns raw movement data (GPS traces as **CSV** or **GeoJSON**) into
interpretable time‑geography visualizations. It's built for researchers, students,
and analysts studying human mobility, activity spaces, and environmental exposure:
bring a trajectory, pick a tool, and read the result on an interactive 3D map.

The app runs locally as a React interface plus a Python analysis service. In the
current release every analysis tool requires that backend; the recommended Docker
setup starts both services with a single command.

Choose an ID column and use **One ID** to study one person or **All IDs** to
map the group in 3D Trajectory, Space-Time Kernel Density and Space-Time Cube.
The tool list includes a [Python example](app/front-end/public/examples/group_analysis.py)
for comparing groups from exported quality or exposure reports. For repeated
runs on raw trajectories, see the [Python guide](docs/guide/python-mcp.md).

## Features

| Tool | What it shows |
|------|---------------|
| **3D Trajectory** | A person's path drawn as a 3D ribbon — space on the map, time rising along the vertical axis. |
| **Space‑Time Prism** | Reachable roads between two timed anchors, with endpoint dwell times and a 3D hull of the road slices. |
| **Space‑Time KDE (STKDE)** | Activity hotspots in space *and* time, via space‑time kernel density estimation. |
| **Space‑Time Cube** | Map GPS counts, person-time and distinct people in 3D, or [estimate dynamic environmental exposure](docs/tools/space-time-cube.md#measure-dynamic-exposure) along each person's path. |

## Getting Started

The fastest way to run ChronoGeoLab is with Docker, which launches the map interface
and the analysis backend together.

### 1. Install Docker Desktop

Install [Docker Desktop](https://docs.docker.com/get-docker/) (Compose v2 included).
It's the only prerequisite for running the app.

> **Not comfortable with the command line?** You don't need it. The
> [Getting Started guide](https://wyzdevin.github.io/ChronoGeoLab/guide/getting-started)
> walks you through installing and running ChronoGeoLab entirely from the **Docker
> Desktop UI** (Option A — no terminal). Follow that, then jump to
> [Step 3](#3-run-your-first-analysis) below.

### 2. Start the app

From the project root:

```bash
docker compose up --build
```

When the build finishes, open **http://localhost:5173**. The backend runs on
`http://localhost:8000` and is wired up automatically. Stop everything with:

```bash
docker compose down
```

### 3. Run your first analysis

1. **Upload data.** Click **Upload** and choose a bundled sample —
   [`demo-datasets/individual/example_1.csv`](demo-datasets/individual/example_1.csv)
   (one real person's day, ~800 GPS points). ChronoGeoLab auto‑detects the
   longitude, latitude, altitude, and time columns, so there's nothing to map.
2. **Visualize the path.** Pick **3D Trajectory** and run it — the day's route
   rises into a 3D ribbon you can orbit, pan, and zoom.
3. **Build a Space‑Time Prism.** Select two timed anchors, choose a travel mode
   and click **Start Building**. Network + Hull snaps both points to roads and
   draws the reachable road fragments beneath a translucent 3D hull. Hover over
   a road for endpoint time windows or click **Export prism GeoJSON** to save them.
4. **Share the map.** Choose **Export HTML** at the upper right. Open the file in a browser, toggle layers in the **Legend**, and hover over a feature to see its data. The map and attribute table work offline.
5. **Save a high-resolution image.** Choose **Export PNG** in the studio or an exported HTML map. Select a 2048 or 4096 pixel long edge and whether to include the legend.

<div align="center">
<img src="docs/public/getting-started/visualized-trajectory.png" alt="A visualized 3D trajectory" width="49%">
<img src="docs/public/getting-started/stp-result.png" alt="A space-time prism result" width="49%">
</div>

📖 Full step‑by‑step walkthrough with screenshots: **[Getting Started →](https://wyzdevin.github.io/ChronoGeoLab/guide/getting-started)**

## Bring your own data

ChronoGeoLab reads **CSV** and **GeoJSON**. Only two fields are required; the rest
are optional and unlock more tools:

| Field | Required | Notes |
|-------|:--------:|-------|
| **Location** | ✅ | `longitude` + `latitude` columns (CSV) or a GeoJSON `Point`. `altitude` is used when present. |
| **Timestamp** | ✅ | Unix seconds or an ISO date‑time column. |
| User / trajectory ID | — | Keeps multiple people or tracks separate instead of merging them. |
| Stay / place label | — | Groups points by activity (home, work, a visit). |
| Environmental value | — | Exposure readings such as noise, pollution, or temperature. |

Columns are auto‑detected on upload. See
[Preparing Your Data](https://wyzdevin.github.io/ChronoGeoLab/guide/data-format) for
the full format reference, and [`demo-datasets/`](demo-datasets/) for more samples
(individual days and a 30‑user synthetic set).

### Privacy and network access

In the standard local setup, analysis data travels between your browser and the
local Flask service. The app still requests basemap tiles from CARTO, Esri, or
Mapbox, and road-network prisms can query public OpenStreetMap Overpass services
for the selected area. The individual demo traces contain precise real-world
coordinates and timestamps; treat them as sensitive and confirm appropriate
permission before redistributing them.

### AI Assistant preview

Open **AI Assistant** to describe the map you want. The model prepares settings for a 3D trajectory, space-time kernel density, a space-time cube of point counts, person-minutes, unique individuals or dynamic exposure, or a space-time prism. For a prism, use **Open Prism Explorer** to confirm the map anchors and run the analysis. Open **AI configuration**, enter a [personal OpenRouter key](https://openrouter.ai/settings/keys) and choose a model that supports tool calling. The app remembers the key on your device until you click **Clear key**. Each approved question sends it through the displayed GIS backend to OpenRouter, along with the question, anonymous field roles and previous settings. See [setup, privacy and the test dataset](docs/guide/assistant.md).

### Python, Jupyter and MCP

Use [`compute_pna`](docs/tools/space-time-prism.md#compute-the-potential-network-area-in-python) for reachable roads and their time windows, or [`compute_stp`](docs/tools/space-time-prism.md#compute-a-prism-directly-in-python) for a network prism with anchors and time slices. The [PNA](python/examples/compute_pna.py) and [STP](python/examples/compute_stp.py) examples run offline with the same local roads.

Run all four analyses, measure dynamic exposure, reuse presets and export interactive maps from [Python, Jupyter or a local MCP client](docs/guide/python-mcp.md). Try the [example notebook](python/examples/quickstart.ipynb) with synthetic data. Direct HTTP integrations can also use [OpenAPI](docs/reference/api.md#calling-analyses-from-ai-clients).

## Windows and macOS desktop beta

[Download v1.1.0-beta.1](https://github.com/WYZDevin/ChronoGeoLab/releases/tag/v1.1.0-beta.1)
for Windows x64 (installer or portable ZIP) or macOS 15+ (Apple silicon or Intel DMG).
The desktop app includes the analysis API. Windows requires WebView2. Windows packages
are unsigned and Mac apps have no Apple notarization. See the
[desktop build and installation guide](desktop/README.md) for details.

## Run locally (development)

Requires **Node.js** (version pinned in `package.json`), **Python ≥ 3.12**, and
[**uv**](https://docs.astral.sh/uv/getting-started/installation/).

**Frontend**

```bash
cd app/front-end
cp ../../.env.example .env     # optional: set VITE_MAPBOX_API_KEY for the satellite basemap
npm install
npm run dev                    # Vite dev server → http://localhost:5173
```

**Backend** (required for analysis in this release)

```bash
cd app/back-end
uv sync                                # install dependencies
uv run flask --app app run -p 8000     # start Flask → http://localhost:8000
uv run pytest tests/                   # run the test suite
```

The frontend detects the backend via `/api/v1/health`. You can browse the interface
without it, but analysis tools remain disabled until the API is available.

<details>
<summary><b>Architecture &amp; tech stack</b></summary>

```mermaid
flowchart TD
    subgraph Frontend ["Frontend (React + deck.gl)"]
        CSV["CSV / GeoJSON upload"] --> Resolver["ExecutionResolver"]
        Resolver --> API["backendApiService (HTTP)"]
        API --> Norm["backend-normalizer"] --> Results
        Results --> DeckMap["deck.gl + maplibre map"]
    end
    subgraph Backend ["Backend (Flask API)"]
        Flask["/api/v1/tools/:id/execute"] --> Tool["tool.execute() (geopandas + shapely)"]
        Tool --> GeoJSON["GeoJSON + runMeta"]
    end
    API -->|POST| Flask
    GeoJSON -->|JSON| Norm
```

| Layer | Technology |
|-------|-----------|
| UI | React 18 + TypeScript, Vite 6, Tailwind CSS 4, Radix UI / shadcn/ui |
| Map | deck.gl 9, react‑map‑gl 7, maplibre‑gl 4 |
| State | Redux Toolkit |
| Geospatial (browser fallback, currently disabled) | Turf.js 7 |
| Backend | Flask 3, geopandas 1.x, Shapely 2, SciPy |
| Tooling (Python) | uv |

Full details: [Architecture reference](https://wyzdevin.github.io/ChronoGeoLab/reference/architecture)
· [API reference](https://wyzdevin.github.io/ChronoGeoLab/reference/api)
· [Deployment](https://wyzdevin.github.io/ChronoGeoLab/reference/deployment).
Deploying to Docker Hub is covered in [DEPLOY.md](DEPLOY.md).

</details>

## Documentation

The full documentation site lives at **[wyzdevin.github.io/ChronoGeoLab](https://wyzdevin.github.io/ChronoGeoLab/)** (source in [`docs/`](docs/)):

- [Getting Started](https://wyzdevin.github.io/ChronoGeoLab/guide/getting-started) — install and run your first analysis
- [Preparing Your Data](https://wyzdevin.github.io/ChronoGeoLab/guide/data-format) — supported formats and fields
- [Tools](https://wyzdevin.github.io/ChronoGeoLab/tools/) — each tool, its parameters, and the algorithm behind it
- [Architecture](https://wyzdevin.github.io/ChronoGeoLab/reference/architecture) & [API](https://wyzdevin.github.io/ChronoGeoLab/reference/api) — for developers
- [Contributing](https://wyzdevin.github.io/ChronoGeoLab/contributing/) — how to contribute, with or without an AI agent

## Contributing

Contributions are welcome — from humans and AI coding agents alike. Start with
[`CONTRIBUTING.md`](CONTRIBUTING.md) for setup, validation, and PR
expectations.

### Using AI for contribution

ChronoGeoLab follows the [AGENTS.md](https://agents.md) standard, so most
coding agents pick up the project rules automatically:

- **Codex, Cursor, Copilot coding agent, Jules, and most others** read
  [`AGENTS.md`](AGENTS.md) and the nested guides in
  [`app/front-end/`](app/front-end/AGENTS.md) and
  [`app/back-end/`](app/back-end/AGENTS.md) on their own — no setup needed.
- **Claude Code** reads `CLAUDE.md`, which imports `AGENTS.md`.
- **Any other agent** — start your session with:
  *"Read `AGENTS.md` and the nested `AGENTS.md` files before making changes."*

Each `AGENTS.md` is a table of contents: the hard rules up front, then
pointers to everything an agent needs — including the step-by-step playbook
for [adding or updating an analysis tool](https://wyzdevin.github.io/ChronoGeoLab/contributing/adding-a-tool).

You are responsible for what your agent produces: review the diff, run the
validation checks, and fill in the PR template honestly.

## Citation

If you use ChronoGeoLab in your research, teaching, publications, presentations, or
derivative software, please cite it (see [`CITATION.cff`](CITATION.cff)):

```bibtex
@software{wu_wang_2026_chronogeolab,
  author  = {Wu, Devin Yongzhao and Wang, Jue},
  title   = {ChronoGeoLab: An open toolkit for time-geographic visualization,
             space-time analysis, and mobility-based exposure research},
  version = {1.0.1},
  year    = {2026},
  note    = {Computer software},
  url     = {https://github.com/WYZDevin/ChronoGeoLab/}
}
```

## Credits & License

Developed by **[GISPark Lab](https://juewang.space/#GISPARKLAB)** — Devin Yongzhao Wu and Jue Wang.

Released under the [MIT License](LICENSE). Copyright © 2026 Devin Yongzhao Wu and Jue Wang.
