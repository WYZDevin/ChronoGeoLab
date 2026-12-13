# Deployment

## Docker (recommended)

Both services are containerized. The repo ships two compose files:

| File | Use |
|------|-----|
| `docker-compose.yml` | **Builds** both images locally and runs them. |
| `docker-compose.prod.yml` | **Pulls** pre-built images from Docker Hub and runs them. |

### Build & run locally

```bash
docker compose up --build      # → frontend http://localhost:5173, backend http://localhost:8000
docker compose down            # stop
```

### Run from published images

```bash
docker compose -f docker-compose.prod.yml up
```

Published images:

- `yongzwu/chronogeolab-backend:latest`
- `yongzwu/chronogeolab-frontend:latest`

### Update an existing installation

Starting an existing container does not check for a newer image. Pull and
recreate both stateless services to update safely:

```bash
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d --force-recreate
```

In Docker Desktop, stop and delete the two `cgl-*` containers, pull both images
again, then recreate the containers with the same ports. No project data is
stored inside these containers. The derived, public OpenStreetMap road cache is
stored separately in the named `osm-cache` volume and survives recreation.

### Configuring the backend URL

The frontend bakes `VITE_BACKEND_URL` at **build time**. To target a different
backend, set it before building:

```bash
VITE_BACKEND_URL=https://api.example.com docker compose build frontend
```

or edit the `args` under the `frontend` service in `docker-compose.yml`.

### Persistent OpenStreetMap cache

Both Compose configurations mount an `osm-cache` named volume at
`/app/osm-cache`. It stores public OSM road data and the queried geographic
bounds (which may reflect study locations), but not users' trajectories,
individual anchors, prism results, or other project datasets. Normal
`docker compose down` and image updates preserve it; `docker compose down -v`
removes the volume.

For a stand-alone backend, the default cache path is
`$XDG_CACHE_HOME/ChronoGeoLab/osm-cache` (or `~/.cache/ChronoGeoLab/osm-cache`).
The desktop app uses its existing application-data directory. Configure:

| Backend environment variable | Default | Purpose |
|---|---|---|
| `STP_OSM_CACHE_DIR` | User cache directory (Docker: `/app/osm-cache`) | Persistent local directory; must be writable by the backend. |
| `STP_OSM_CACHE_MAX_AGE_DAYS` | `0` | No automatic expiration. A positive value explicitly enables refresh after that many days. |
| `STP_OSM_CACHE_MAX_MB` | `2048` | Disk road-payload limit in MiB; oldest downloads are evicted when writing, `0` disables road persistence. |

Cache format v2 is stored in a separate subdirectory. Pre-existing cache files
are not treated as verified coverage because their rounded bounds and response
completeness cannot be guaranteed. The old files are not automatically deleted.
Use a private cache directory controlled by the backend (do not import cache
files supplied by another party).

## The images

| Image | Base | Notes |
|-------|------|-------|
| Backend | `python:3.12-slim` + `uv` | Installs locked deps, runs Flask. Health-checked on `/api/v1/health`. |
| Frontend | `node:24` build → `nginx:alpine` | Builds the Vite bundle, serves static files via Nginx. |

The frontend `depends_on` the backend's health check, so it only starts once the
API is ready.

## Building without Docker

```bash
# Frontend → static files in app/front-end/dist
cd app/front-end && npm ci && npm run build

# Backend → run with any WSGI server
cd app/back-end && uv sync
```

## Documentation site

This documentation is a [VitePress](https://vitepress.dev/) site under `docs/`.

```bash
npm install            # once, at the repo root (installs vitepress)
npm run docs:dev       # local preview with hot reload
npm run docs:build     # static output → docs/.vitepress/dist
npm run docs:preview   # serve the built site
```

It deploys automatically to **GitHub Pages** via
`.github/workflows/docs.yml` on every push to `main` that touches `docs/`.
Enable it once in **GitHub → Settings → Pages → Source: GitHub Actions**. The
published URL is:

<https://wyzdevin.github.io/ChronoGeoLab/>
