"""Compare retained Cube paths or a complete Network + Hull result with polygon readings."""

from math import isfinite
from typing import Any, Literal

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely as sh
from pydantic import BaseModel, ConfigDict, Field

from .polygon_estimator import estimate_exposure, weighted_mean
from .tools.space_time_prism.compute import STPResult, _expand_network

type Average = Literal["arithmetic", "energy"]
type Scope = Literal["pooled", "person", "network", "slice"]


class Collection(BaseModel):
    type: Literal["FeatureCollection"]
    features: list[dict[str, Any]] = Field(min_length=1, max_length=500_000)


class PolygonExposureRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["path", "prism"]
    environment: Collection = Field(description="Static or hourly UTC WGS84 polygons.")
    track: Collection = Field(
        description="Cube duration segments or complete packed prism roads and both anchors."
    )
    indicator: str = Field(min_length=1, max_length=256)
    averaging: Average = "arithmetic"


class ExposureRow(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    scope: Scope
    person: str | None = None
    slice: int | None = None
    elapsedSeconds: float | None = None
    weight: Literal["duration", "length", "pdt", "uniform"]
    weightUnit: Literal["s", "m", "m·s", "points"]
    exposure: float | None
    coverage: float | None
    coveredWeight: float
    totalWeight: float


class PolygonReport(BaseModel):
    success: Literal[True] = True
    indicator: str
    averaging: Average
    hourly: bool
    rows: list[ExposureRow]


def _number(value: Any) -> bool:
    return (
        isinstance(value, (int, float, np.integer, np.floating))
        and not isinstance(value, bool)
        and isfinite(value)
    )


def _frame(collection: Collection, types: set[str], fields: set[str]) -> gpd.GeoDataFrame:
    # Limit properties before constructing a table, including for direct API callers.
    features = []
    for f in collection.features:
        geom, props = f.get("geometry"), f.get("properties")
        if (
            f.get("type") != "Feature"
            or not isinstance(props, dict)
            or not isinstance(geom, dict)
            or geom.get("type") not in types
            or not isinstance(geom.get("coordinates"), list)
        ):
            raise ValueError(f"Expected GeoJSON features of type {', '.join(sorted(types))}.")
        features.append(
            {
                "geometry": geom,
                "properties": {k: props[k] for k in fields if k in props},
            }
        )
    frame = gpd.GeoDataFrame.from_features(features, crs=4326)
    xy = sh.get_coordinates(frame.geometry.array)
    if frame.geometry.is_empty.any() or not np.isfinite(xy).all() or (np.abs(xy) > [180, 90]).any():
        raise ValueError("Use nonempty WGS84 geometries with valid longitude and latitude.")
    return frame


def _row(scope: Scope, record: dict, *, stationary=False) -> ExposureRow:
    weight = record["weight"]
    unit = {
        "duration": "s",
        "length": "m",
        "pdt": "s" if stationary else "m·s",
        "uniform": "points",
    }
    return ExposureRow(
        scope=scope,
        person=record.get("user_id"),
        slice=record.get("_slice"),
        elapsedSeconds=record.get("elapsed_sec"),
        weight=weight,
        weightUnit=unit[weight],
        exposure=None if pd.isna(record["exposure"]) else record["exposure"],
        coverage=None if pd.isna(record["coverage"]) else record["coverage"],
        coveredWeight=record["covered_weight"],
        totalWeight=record["total_weight"],
    )


def _paths(req: PolygonExposureRequest, env: gpd.GeoDataFrame) -> list[ExposureRow]:
    path = _frame(req.track, {"LineString"}, {"user_id", "time_value", "duration_seconds"})
    if "duration_seconds" not in path or not all(
        _number(v) and v > 0 for v in path.duration_seconds
    ):
        raise ValueError("Every Cube segment needs a positive duration_seconds.")
    if "time_value" not in path or not all(isinstance(t, str) for t in path.time_value):
        raise ValueError("Every Cube segment needs an ISO start time in time_value.")
    if "user_id" in path and not all(
        isinstance(v, str) and v.strip() or _number(v) for v in path.user_id
    ):
        raise ValueError("Supply valid user_id values on every segment or omit them all.")
    if "user_id" in path:
        path["user_id"] = path.user_id.astype(str)
    estimates = estimate_exposure(
        env, path, indicator=req.indicator, weight="duration", averaging=req.averaging
    )
    if "user_id" not in estimates:
        return [_row("pooled", estimates.iloc[0].to_dict())]

    # Recombine participant means by matched seconds, including in energy space.
    # This avoids intersecting the full trajectory a second time.
    covered = float(estimates.covered_weight.sum())
    total = float(estimates.total_weight.sum())
    mean = None
    if covered:
        valid = estimates[estimates.covered_weight > 0]
        values, weights = valid.exposure.to_numpy(), valid.covered_weight.to_numpy()
        mean = weighted_mean(values, weights, req.averaging)
    pooled = ExposureRow(
        scope="pooled",
        weight="duration",
        weightUnit="s",
        exposure=mean,
        coveredWeight=covered,
        totalWeight=total,
        coverage=min(1, covered / total),
    )
    return [pooled, *[_row("person", r) for r in estimates.to_dict("records")]]


def _unpack(collection: Collection) -> STPResult:
    frame = _frame(
        collection,
        {"MultiLineString", "Point"},
        {"_dataset_type", "anchor_role", "_timestamp", "windows_sec", "time_slices"},
    )
    if not {"_dataset_type", "anchor_role", "_timestamp", "windows_sec", "time_slices"} <= set(
        frame
    ):
        raise ValueError("Supply the packed network and two timed prism anchors.")
    anchors = frame[frame._dataset_type == "prism-anchors"].sort_values("_timestamp")
    packed = frame[frame._dataset_type == "network-pna"]
    if (
        len(anchors) != 2
        or packed.empty
        or len(packed) + 2 != len(frame)
        or not anchors.geom_type.eq("Point").all()
        or anchors.anchor_role.tolist() != ["start_anchor", "end_anchor"]
        or not all(_number(t) for t in anchors._timestamp)
    ):
        raise ValueError("Supply both ordered prism anchors and all reachable roads.")
    start, end = anchors._timestamp
    budget = (end - start) / 1000
    count = anchors.time_slices.iloc[0]
    if not 0 < budget <= 7200 or not _number(count) or not 2 <= count <= 30 or count % 1:
        raise ValueError("Prism budgets must be within 120 minutes with 2 to 30 slices.")
    if not anchors.time_slices.eq(count).all():
        raise ValueError("Both anchors must describe the same prism.")
    stationary = len(packed) == 1 and packed.geometry.iloc[0].geom_type == "Point"
    n = 0
    for geometry, windows in zip(packed.geometry, packed.windows_sec, strict=True):
        if not isinstance(windows, list):
            raise ValueError("Missing road time windows.")
        if stationary:
            if windows != [[0, budget]]:
                raise ValueError("A stationary point must cover the whole prism budget.")
            continue
        if (
            geometry.geom_type != "MultiLineString"
            or len(windows) != len(geometry.geoms)
            or (sh.get_num_coordinates(sh.get_parts(geometry)) != 2).any()
        ):
            raise ValueError("Each straight road fragment must have exactly one time window.")
        n += len(windows)
        if n * count > 3_000_000:
            raise ValueError("Too many road fragments. Use fewer slices or a smaller prism.")
        for w in windows:
            if not isinstance(w, list) or len(w) != 5 or not all(map(_number, w)):
                raise ValueError("Invalid packed road time window.")
            ea, la, eb, lb, _ = w
            if not (0 <= ea <= la <= budget + 1e-6 and 0 <= eb <= lb <= budget + 1e-6):
                raise ValueError("Road time windows must lie inside the prism budget.")
    return STPResult(
        network=_expand_network(packed),
        anchors=anchors,
        summary={"total_budget_sec": budget, "time_slices": int(count)},
        warnings=[],
    )


def _prism(req: PolygonExposureRequest, env: gpd.GeoDataFrame) -> list[ExposureRow]:
    prism = _unpack(req.track)
    start, end = pd.to_datetime(prism.anchors._timestamp, unit="ms", utc=True)
    stationary = prism.network.geometry.iloc[0].geom_type == "Point"

    def estimate(track, weight):
        return estimate_exposure(
            env,
            track,
            indicator=req.indicator,
            averaging=req.averaging,
            weight=weight,
            start_time=start,
        ).to_dict("records")

    pdt = estimate(prism.network, "pdt")[0]
    rows = [_row("network", pdt, stationary=stationary)]
    # Length alone defines no time at which to sample a changing environment.
    if not stationary and ("hour" not in env or start.floor("h") == end.floor("h")):
        rows.append(_row("network", estimate(prism.network, "length")[0]))
    rows.extend(_row("slice", r) for r in estimate(prism.slices, "auto"))
    return rows


def polygon_exposure(req: PolygonExposureRequest) -> PolygonReport:
    if req.indicator in {"hour", "geometry"} or not req.indicator.strip():
        raise ValueError("Choose a numeric environmental indicator.")
    env = _frame(req.environment, {"Polygon", "MultiPolygon"}, {req.indicator, "hour"})
    if req.indicator not in env:
        raise ValueError("The selected indicator is missing from the polygons.")
    rows = _paths(req, env) if req.kind == "path" else _prism(req, env)
    return PolygonReport(
        indicator=req.indicator, averaging=req.averaging, hourly="hour" in env, rows=rows
    )
