# ChronoGeoLab for Python

Run time geography, STKDE, Space-Time Cube and network Prism analyses through
the local Flask service. Use the bundled offline map in Python, Jupyter or a
local stdio MCP host.

Follow the [setup and permissions guide](../docs/guide/python-mcp.md) and open
[quickstart.ipynb](examples/quickstart.ipynb). Tests use the synthetic fixtures
in `examples/` and a running GIS backend at `http://127.0.0.1:8000/api/v1`.
Set `CHRONOGEOLAB_API` to use a different test service.

From this directory, after installing the frontend dependencies, build and test
with the following commands.

```sh
uv venv --python 3.12
uv pip install '.[mcp,png,notebook,test]' hatchling
.venv/bin/python -m playwright install chromium
.venv/bin/python -m ipykernel install --sys-prefix --name chronogeolab --display-name ChronoGeoLab
.venv/bin/ruff check .
.venv/bin/python -m pytest -q
.venv/bin/python -m hatchling build -t wheel
```

Run `node build-python-viewer.mjs` from `app/front-end` after changing the
renderer for source-based tests. Rebuild and reinstall the wheel to update an
existing notebook kernel or MCP environment.
