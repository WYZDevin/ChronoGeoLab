"""Execute the shipped study in a clean kernel using the installed package."""

import json
import shutil
import sys

import nbformat
from nbclient import NotebookClient

from .conftest import EXAMPLES


def test_example_notebook(tmp_path, monkeypatch):
    for name in ("tracks.csv", "hourly.geojson", "roads.geojson"):
        shutil.copyfile(EXAMPLES / name, tmp_path / name)
    kernel = tmp_path / "kernels" / "chronogeolab"
    kernel.mkdir(parents=True)
    (kernel / "kernel.json").write_text(
        json.dumps(
            {
                "argv": [sys.executable, "-m", "ipykernel_launcher", "-f", "{connection_file}"],
                "display_name": "ChronoGeoLab",
                "language": "python",
            }
        )
    )
    monkeypatch.setenv("JUPYTER_PATH", str(tmp_path))
    monkeypatch.setenv("IPYTHONDIR", str(tmp_path / "ipython"))
    monkeypatch.setenv("CHRONOGEOLAB_EXPORT_PNG", "1")
    book = nbformat.read(EXAMPLES / "quickstart.ipynb", as_version=4)
    NotebookClient(book, kernel_name="chronogeolab", timeout=90).execute(cwd=str(tmp_path))
    maps = [
        output
        for cell in book.cells
        for output in cell.get("outputs", [])
        if "ChronoGeoLab interactive map" in output.get("data", {}).get("text/html", "")
    ]
    assert len(maps) == 3
    out = tmp_path / "outputs"
    for filename in (
        "people.csv",
        "cells.geojson",
        "exposure.html",
        "exposure.png",
        "replay.py",
        "time_geography.html",
        "space_time_cube.html",
        "stkde.html",
        "space_time_prism.html",
    ):
        assert (out / filename).stat().st_size > 0
