"""Versioned map descriptions and self-contained HTML, notebook and PNG outputs."""

from __future__ import annotations

import html
import os
import re
import tempfile
import webbrowser
from importlib.resources import files
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .workspace import Dataset, encode, identifier

Hex = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]


class Style(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    label: str | None = Field(None, min_length=1, max_length=120)
    color: str | None = Field(None, min_length=1, max_length=128)
    palette: list[Hex] | None = Field(None, min_length=2, max_length=16)
    domain: tuple[float, float] | None = None
    opacity: float | None = Field(None, ge=0, le=1)
    visible: bool = True
    fill: bool = True
    minimum: float | None = None

    @model_validator(mode="after")
    def ordered(self):
        if self.domain and self.domain[0] >= self.domain[1]:
            raise ValueError("Use an increasing color domain.")
        return self


class Camera(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    longitude: float | None = Field(None, ge=-180, le=180)
    latitude: float | None = Field(None, ge=-90, le=90)
    zoom: float | None = Field(None, ge=0, le=22)
    pitch: float | None = Field(None, ge=0, le=80)
    bearing: float | None = None
    slice_index: int | None = Field(None, ge=0)
    title: str | None = Field(None, max_length=100)


class Map:
    def __init__(self, client, spec=None):
        self.client = client
        self.spec = spec or {
            "id": identifier("map"),
            "revision": 0,
            "version": 1,
            "layers": [],
            "camera": {},
        }

    @property
    def id(self):
        return self.spec["id"]

    @property
    def revision(self):
        return self.spec["revision"]

    def _save(self, **changes):
        store = self.client.workspace
        if self.revision and store.read(self.id, "map")["revision"] != self.revision:
            raise ValueError("Stale map revision. Reopen this map before editing.")
        value = {**self.spec, **changes, "revision": self.revision + 1}
        store.save(self.id, value, replace=bool(self.revision))
        self.spec = value
        return self

    def add_run(self, run, layer=None, *, show_trajectory=True, **style):
        if run.client.workspace.root != self.client.workspace.root or not run.layers:
            raise ValueError("Choose a run with map layers from this workspace.")
        if layer and layer not in run.layers:
            raise ValueError(f"Choose one of {run.layers}.")
        prism = run.manifest["tool"] == "space-time-prism"
        if prism and layer:
            raise ValueError("Render a prism with its anchors and network together.")
        selected = run.layers if not layer else [layer]
        if not show_trajectory:
            selected = [n for n in selected if n != "trajectory"]
        if not selected:
            raise ValueError("No selected layer.")
        settings = Style.model_validate(style).model_dump(exclude_none=True)
        self._check_color(settings, run.content(selected[0]), prism=prism)
        entry = {"run": run.id, "names": selected, "style": settings}
        return self._save(layers=[*self.spec["layers"], entry])

    def add_layer(
        self, data, *, kind: Literal["auto", "point", "polygon", "line", "cube"] = "auto", **style
    ):
        if kind not in {"auto", "point", "line", "polygon", "cube"}:
            raise ValueError("Invalid layer kind.")
        ds = (
            self.client.get_dataset(data)
            if isinstance(data, (str, Dataset))
            else self.client.dataset(data)
        )
        collection = ds.collection()
        types = {f["geometry"]["type"].removeprefix("Multi") for f in collection["features"]}
        if kind == "auto":
            kind = {"Point": "point", "Polygon": "polygon", "LineString": "line"}.get(
                next(iter(types))
            )
        if not kind or types != {
            {"point": "Point", "line": "LineString", "polygon": "Polygon", "cube": "Polygon"}[kind]
        }:
            raise ValueError("Select a matching geometry type for this layer.")
        settings = Style.model_validate(style).model_dump(exclude_none=True)
        self._check_color(settings, collection)
        entry = {"dataset": ds.id, "kind": kind, "style": settings}
        return self._save(layers=[*self.spec["layers"], entry])

    @staticmethod
    def _check_color(settings, collection, *, prism=False):
        if prism and (settings.get("color") or not settings["fill"]):
            raise ValueError("Prism parts use their own colors and fills.")
        key = settings.get("color")
        if not key:
            if any(s in settings for s in ("minimum", "domain", "palette")):
                raise ValueError("Choose a numeric color field first.")
            return
        if key.startswith("#"):
            if not re.fullmatch("#[0-9a-fA-F]{6}", key) or any(
                k in settings for k in ("minimum", "domain", "palette")
            ):
                raise ValueError("Choose a valid hex color or numeric field.")
            return
        found = False
        for f in collection["features"]:
            props = f["properties"]
            found |= key in props
            if props.get(key) is not None and type(props[key]) not in (float, int):
                raise ValueError("Use a numeric field to color the layer.")
        if not found:
            raise ValueError("Missing color field.")
        if "minimum" in settings:
            if any(
                f["properties"].get("_dataset_type", "").startswith("time-geography-trajectory")
                for f in collection["features"]
            ):
                raise ValueError("Filtering individual fixes can join disconnected path segments.")
            if not any(
                f["properties"].get(key) is not None and f["properties"][key] >= settings["minimum"]
                for f in collection["features"]
            ):
                raise ValueError("The display minimum excludes all features.")

    def update(self, index=0, *, camera=None, **style):
        layers = self.spec["layers"].copy()
        if not 0 <= index < len(layers):
            raise ValueError("Invalid layer index.")
        layer = layers[index].copy()
        if style:
            settings = Style.model_validate({**layer["style"], **style}).model_dump(
                exclude_none=True
            )
            if "run" in layer:
                run = self.client.get_run(layer["run"])
                data = run.content(layer["names"][0])
                self._check_color(settings, data, prism=run.manifest["tool"] == "space-time-prism")
            else:
                self._check_color(settings, self.client.get_dataset(layer["dataset"]).collection())
            layer["style"] = settings
            layers[index] = layer
        view = Camera.model_validate({**self.spec["camera"], **(camera or {})})
        return self._save(layers=layers, camera=view.model_dump(exclude_none=True))

    def _scene(self):
        if not self.spec["layers"]:
            raise ValueError("Add a layer before rendering.")
        groups = []
        for layer in self.spec["layers"]:
            if "run" in layer:
                run = self.client.get_run(layer["run"])
                groups.append(
                    dict(
                        tool=run.manifest["tool"],
                        options=run.manifest["parameters"],
                        outputs=[run.content(n) for n in layer["names"]],
                        style=layer["style"],
                    )
                )
            else:
                data = self.client.get_dataset(layer["dataset"]).collection()
                groups.append(dict(kind=layer["kind"], outputs=[data], style=layer["style"]))
        return {"version": 1, "groups": groups, "camera": self.spec["camera"]}

    def to_html(self):
        scene = encode(self._scene()).decode().replace("<", r"\u003c")
        asset = files("chronogeolab").joinpath("viewer.js")
        if not asset.is_file():
            raise RuntimeError("Missing map viewer. Build the SDK wheel first.")
        script = re.sub(r"</script", r"<\\/script", asset.read_text(encoding="utf8"), flags=re.I)
        return (
            '<!doctype html><html lang="en"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>ChronoGeoLab · map</title><body><div id="root"></div>'
            f'<script id="scene" type="application/json">{scene}</script>'
            '<script>window.addEventListener("error",()=>{document.body.dataset.render="error"});</script>'
            f"<script>{script}</script></body></html>"
        )

    def save_html(self, path):
        path = Path(path)
        path.write_text(self.to_html(), encoding="utf8")
        return path

    def _repr_html_(self):
        return (
            '<iframe title="ChronoGeoLab interactive map" sandbox="allow-scripts" '
            'style="border:0;width:100%;height:540px" srcdoc="'
            + html.escape(self.to_html())
            + '"></iframe>'
        )

    def show(self):
        try:
            from IPython import get_ipython
            from IPython.display import display

            if getattr(get_ipython(), "kernel", None):
                display(self)
                return
        except ImportError:
            pass
        with tempfile.NamedTemporaryFile(suffix=".html", delete=False) as f:
            f.write(self.to_html().encode())
        webbrowser.open(Path(f.name).as_uri())

    def save_png(self, path, *, width=1280, height=800):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as exc:
            raise RuntimeError(
                "Install chronogeolab[png] and playwright install chromium."
            ) from exc
        if not (320 <= width <= 4096 and 240 <= height <= 4096):
            raise ValueError("Choose an image size from 320x240 to 4096x4096.")
        # Use a separate thread to support Jupyter's active asyncio event loop.
        from concurrent.futures import ThreadPoolExecutor

        document = self.to_html()

        def capture():
            with sync_playwright() as pw:
                browser = pw.chromium.launch(
                    executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"),
                    args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
                )
                page = browser.new_page(viewport={"width": width, "height": height})
                page.route("**/*", lambda route: route.abort())
                page.set_content(document)
                page.wait_for_function("document.body.dataset.render", timeout=30000)
                if page.get_attribute("body", "data-render") != "ready":
                    raise RuntimeError("Map rendering failed. Check WebGL and the selected layers.")
                page.screenshot(path=str(path), type="png")
                browser.close()

        with ThreadPoolExecutor(1) as pool:
            pool.submit(capture).result()
        return Path(path)
