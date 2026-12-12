"""Local data snapshots and immutable, reopenable analysis results."""

from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING
from uuid import uuid4

import geopandas as gpd
import pandas as pd

if TYPE_CHECKING:
    from .client import Client


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def identifier(prefix):
    return prefix + "_" + uuid4().hex


def safe_name(name):
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", name):
        raise ValueError("Use an ID or name with letters, digits, underscores and hyphens.")
    return name


def write_new(path: Path, data: bytes):
    with path.open("xb") as f:
        f.write(data)


class Workspace:
    def __init__(self, directory):
        self.root = Path(directory).expanduser().resolve()
        self.store = self.root / ".chronogeolab"
        if self.store.is_symlink():
            raise ValueError("Invalid workspace directory.")
        self.store.mkdir(mode=0o700, parents=True, exist_ok=True)

    def path(self, key, suffix=".json"):
        p = self.store / (safe_name(key) + suffix)
        if p.is_symlink():
            raise ValueError("Workspace links are not allowed.")
        return p

    def save(self, key, value, *, replace=False):
        path = self.path(key)
        data = encode(value)
        if not replace:
            write_new(path, data)
        else:
            tmp = self.path(identifier("pending"), ".tmp")
            write_new(tmp, data)
            os.replace(tmp, path)

    def read(self, key, kind):
        if not key.startswith(kind + "_") or not self.path(key).is_file():
            raise ValueError(f"Unknown {kind} ID.")
        obj = json.loads(self.path(key).read_bytes())
        if obj.get("version") != 1 or obj.get("id") != key:
            raise ValueError("Invalid or incompatible workspace manifest.")
        return obj

    def list(self, kind):
        for path in sorted(self.store.glob(kind + "_*.json")):
            yield self.read(path.stem, kind)


def to_collection(frame):
    if not isinstance(frame, gpd.GeoDataFrame) or frame.crs is None:
        raise ValueError("A GeoDataFrame with a defined CRS is required.")
    if frame.empty or frame.geometry.is_empty.any() or frame.geometry.isna().any():
        raise ValueError("Supply nonempty geometry for every row.")
    geo = frame.to_crs(4326)
    w, s, e, n = geo.total_bounds
    if not (-180 <= w <= e <= 180 and -90 <= s <= n <= 90):
        raise ValueError("Invalid WGS84 coordinates. Check the source CRS.")
    return json.loads(geo.to_json(drop_id=True, na="null", default=str, allow_nan=False))


def read_frame(source, *, longitude=None, latitude=None, crs=None, person=None):
    if isinstance(source, (str, Path)):
        path = Path(source)
        if path.suffix.lower() == ".csv":
            source = pd.read_csv(path, dtype={person: str} if person else None)
        elif path.suffix.lower() in (".geojson", ".json"):
            source = json.loads(path.read_bytes())
        else:
            raise ValueError("Use a CSV, GeoJSON or GeoDataFrame.")
    if isinstance(source, dict):
        if source.get("type") != "FeatureCollection":
            raise ValueError("Expected a GeoJSON FeatureCollection.")
        source = gpd.GeoDataFrame.from_features(source, crs=crs or "EPSG:4326")
    if isinstance(source, gpd.GeoDataFrame):
        return source.set_crs(crs) if crs else source.copy()
    if not isinstance(source, pd.DataFrame) or not crs or not longitude or not latitude:
        raise ValueError("Tabular coordinates require longitude, latitude and crs.")
    require_fields(source, longitude, latitude)
    return gpd.GeoDataFrame(
        source.copy(), geometry=gpd.points_from_xy(source[longitude], source[latitude]), crs=crs
    )


def require_fields(frame, *fields):
    for field in fields:
        if field is not None and field not in frame.columns:
            raise ValueError(f"Missing column {field!r}. Check the dataset schema.")


def timestamps(series, unit=None, *, allow_empty=False):
    if unit not in (None, "s", "ms"):
        raise ValueError("Use time_unit='s' or 'ms'.")
    numeric = pd.to_numeric(series, errors="coerce")
    if unit is None and numeric.notna().any() and not pd.api.types.is_datetime64_any_dtype(series):
        raise ValueError("Numeric times require time_unit='s' or 'ms'.")
    times = (
        pd.to_datetime(numeric, unit=unit, utc=True, errors="coerce")
        if unit
        else pd.to_datetime(series, utc=True, format="mixed", errors="coerce")
    )
    if not allow_empty and times.notna().sum() == 0:
        raise ValueError("No valid timestamps. Check the time column and units.")
    return times.map(lambda t: t.isoformat() if pd.notna(t) else None)


@dataclass(frozen=True)
class Dataset:
    workspace: Workspace
    id: str

    @property
    def info(self):
        return self.workspace.read(self.id, "ds")

    def collection(self):
        raw = self.workspace.path(self.id, ".geojson").read_bytes()
        if digest(raw) != self.info["sha256"]:
            raise ValueError("STALE_RUN_INPUT: register the changed dataset again.")
        return json.loads(raw)

    def frame(self):
        return gpd.GeoDataFrame.from_features(self.collection(), crs=4326)


class Run:
    def __init__(self, client: Client, key: str):
        self.client = client
        self.id = key
        self.manifest = client.workspace.read(key, "run")
        self.summary = self.manifest["summary"]
        self.warnings = self.manifest["warnings"]
        self.layers = list(self.manifest["layers"])
        self.tables = list(self.manifest["tables"])

    def content(self, name, table=False):
        names = self.tables if table else self.layers
        if name not in names:
            raise ValueError(f"Select one of {names}.")
        suffix = ".table" if table else ".geojson"
        raw = self.client.workspace.path(self.id + "-" + safe_name(name), suffix).read_bytes()
        if digest(raw) != self.manifest["tables" if table else "layers"][name]:
            raise ValueError("Saved result changed. Rerun the analysis.")
        return json.loads(raw)

    def layer(self, name):
        return gpd.GeoDataFrame.from_features(self.content(name), crs=4326)

    def table(self, name):
        return pd.DataFrame(self.content(name, True))

    def map(self, layer=None, *, show_trajectory=True, **style):
        return self.client.map().add_run(
            self, layer=layer, show_trajectory=show_trajectory, **style
        )

    def save_preset(self, name, *, replace=False):
        self.client.save_preset(
            name, self.manifest["method"], self.manifest["parameters"], replace=replace
        )

    def rerun(self, **changes):
        return self.client.replay(self.id, **changes)

    def python(self):
        args = {**self.manifest["inputs"], **self.manifest["parameters"]}
        from .options import METHODS

        if self.manifest["method"] not in METHODS:
            raise ValueError("Invalid method in run manifest.")
        return (
            "from chronogeolab import Client\nlab = Client(workspace='.')\n"
            f"result = lab.{self.manifest['method']}(**{args!r})\n"
        )
