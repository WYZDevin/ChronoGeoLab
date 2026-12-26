"""In-process access to the same directed network prism as Prism Explorer."""

import json
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path
from typing import Annotated, Any, Literal

import geopandas as gpd
import numpy as np
import shapely
from pydantic import ConfigDict, Field, validate_call

from app.utils import filter_to_research_area

from .directed_prism import EPS
from .interactive import execute_anchor_prism

_RoadSource = dict[str, Any] | gpd.GeoDataFrame | str | Path
_SpeedMode = Literal["walking", "cycling", "driving", "transit", "custom"]
_SpeedAdjustment = Literal["off", "auto", "manual"]
_SpeedFactor = Annotated[float, Field(ge=0.25, le=1.5)]


def _expand_network(packed: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Unpack batched road windows in geometry order, including stationary trips."""
    if packed.geometry.iloc[0].geom_type == "Point":
        first, last = packed.windows_sec.iloc[0][0]
        ea, la, eb, lb, edge = first, last, first, last, [None]
    else:
        ea, la, eb, lb, ids = np.concatenate(packed.windows_sec.to_list()).T
        edge = ids.astype(np.int64)
    return gpd.GeoDataFrame(
        {
            "edge_id": edge,
            "earliest_start_sec": ea,
            "latest_start_sec": la,
            "dwell_start_sec": la - ea,
            "earliest_end_sec": eb,
            "latest_end_sec": lb,
            "dwell_end_sec": lb - eb,
        },
        geometry=shapely.get_parts(packed.geometry.array),
        crs=packed.crs,
    )


def _section(xy: np.ndarray, windows: np.ndarray, elapsed: float):
    """Clip each road to the fractions where earliest <= elapsed <= latest."""
    ea, la, eb, lb = windows
    lo, hi = np.zeros(len(xy)), np.ones(len(xy))
    for a, b in ((ea - elapsed, eb - elapsed), (elapsed - la, elapsed - lb)):
        # Each bound is affine along the fragment. Both must hold at the same point.
        left, right = a > EPS, b > EPS
        lo[left & right] = np.inf
        cut = np.divide(a, a - b, out=np.zeros_like(a), where=left ^ right)
        lo[left] = np.maximum(lo[left], cut[left])
        hi[right] = np.minimum(hi[right], cut[right])
    keep = lo <= hi + EPS
    start, end = xy[keep, 0], xy[keep, 1]
    limits = np.column_stack((lo[keep], hi[keep])).clip(0, 1)
    parts = start[:, None, :] + limits[:, :, None] * (end - start)[:, None, :]
    single = limits[:, 1] - limits[:, 0] < 1e-10
    lines = parts[~single]
    if len(lines):
        yield shapely.multilinestrings(lines)
    if single.any():
        # A junction can be hit by several edges, including a surviving line.
        points = {tuple(p.round(10)): p for p in parts[single, 0]}
        for p in lines.reshape(-1, 2).round(10):
            points.pop(tuple(p), None)
            if not points:
                break
        if points:
            yield shapely.multipoints(list(points.values()))


@dataclass
class STPResult:
    """WGS84 layers and metrics. Road times are seconds from the earlier anchor."""

    network: gpd.GeoDataFrame
    anchors: gpd.GeoDataFrame
    summary: dict[str, Any]
    warnings: list[str]

    @cached_property
    def slices(self) -> gpd.GeoDataFrame:
        """Sample the continuous windows on demand, retaining isolated points."""
        count = self.summary["time_slices"]
        budget = self.summary["total_budget_sec"]
        origin = self.anchors["_timestamp"].iloc[0]
        stationary = self.network.geometry.iloc[0].geom_type == "Point"
        if not stationary:
            xy = shapely.get_coordinates(self.network.geometry.array).reshape(-1, 2, 2)
            windows = (
                self.network[
                    [
                        "earliest_start_sec",
                        "latest_start_sec",
                        "earliest_end_sec",
                        "latest_end_sec",
                    ]
                ]
                .to_numpy()
                .T
            )
        rows = []
        for i in range(count):
            elapsed = budget * i / (count - 1)
            if stationary or i in (0, count - 1):
                anchor = self.anchors.geometry.iloc[0 if i == 0 else -1]
                shapes = [shapely.MultiPoint([(anchor.x, anchor.y)])]
            else:
                shapes = _section(xy, windows, elapsed)
            for geometry in shapes:
                rows.append(
                    {
                        "_slice": i,
                        "elapsed_sec": elapsed,
                        "_timestamp": origin + elapsed * 1000,
                        "geometry": geometry,
                    }
                )
        return gpd.GeoDataFrame(rows, crs=self.network.crs)


@validate_call(config=ConfigDict(arbitrary_types_allowed=True, strict=True, allow_inf_nan=False))
def compute_stp(
    start: dict[str, Any],
    end: dict[str, Any],
    *,
    roads: _RoadSource | None = None,
    use_osm: bool = False,
    road_search: Literal["full", "adaptive"] = "full",
    speed_mode: _SpeedMode = "walking",
    custom_speed: float = 5.0,
    min_activity_minutes: float = 0.0,
    time_slices: int = 15,
    speed_adjustment: _SpeedAdjustment = "off",
    speed_factor: _SpeedFactor = 1.0,
    gps: gpd.GeoDataFrame | None = None,
    time_field: str | None = None,
    research_area: dict[str, Any] | None = None,
) -> STPResult:
    """Compute a network space-time prism without a running server or workspace.

    Each anchor has WGS84 lng, lat and an ISO timestamp or Unix milliseconds.
    Supply roads as a local GeoJSON path, WGS84 FeatureCollection or GeoDataFrame
    with a CRS. Set use_osm=True instead to permit external road retrieval.
    With OSM driving, road_search="adaptive" expands coverage where a trip can continue.
    Custom speed is in km/h. Optional GPS fixes calibrate automatic speed.
    The two anchors may be in either order, up to 120 minutes apart.
    """
    if (roads is not None) == use_osm:
        raise ValueError("Supply roads or set use_osm=True, but not both.")
    if not use_osm and not isinstance(roads, gpd.GeoDataFrame):
        if isinstance(roads, (str, Path)):
            roads = json.loads(Path(roads).read_text(encoding="utf-8-sig"))
        if not isinstance(roads, dict) or roads.get("type") != "FeatureCollection":
            raise ValueError("Expected a GeoJSON FeatureCollection of road lines.")
    options = {
        "prismMode": "network-hull",
        "roadNetworkData": roads,
        "autoDownloadOSM": use_osm,
        "roadSearch": road_search,
        "speedMode": speed_mode,
        "customSpeed": custom_speed,
        "minActivityMinutes": min_activity_minutes,
        "timeSlices": time_slices,
        "speedAdjustment": speed_adjustment,
        "speedFactor": speed_factor,
        "_researchArea": research_area,
    }
    trajectory = gps.to_crs(4326) if gps is not None else None
    network, anchors = execute_anchor_prism(start, end, options, trajectory, time_field)
    if research_area:
        network = filter_to_research_area(network, research_area)
        anchors = filter_to_research_area(anchors, research_area)
        if len(anchors) != 2:
            raise ValueError("Both snapped anchors must be inside the research area.")
    return STPResult(
        network=_expand_network(network),
        anchors=anchors,
        summary=anchors.attrs["prism_summary"],
        warnings=network.attrs.get("warnings", []) + anchors.attrs.get("warnings", []),
    )


def compute_pna(
    start: dict[str, Any],
    end: dict[str, Any],
    *,
    roads: _RoadSource | None = None,
    use_osm: bool = False,
    road_search: Literal["full", "adaptive"] = "full",
    speed_mode: _SpeedMode = "walking",
    custom_speed: float = 5.0,
    min_activity_minutes: float = 0.0,
    speed_adjustment: _SpeedAdjustment = "off",
    speed_factor: _SpeedFactor = 1.0,
    gps: gpd.GeoDataFrame | None = None,
    time_field: str | None = None,
    research_area: dict[str, Any] | None = None,
) -> gpd.GeoDataFrame:
    """Compute the potential network area between two timed WGS84 anchors.

    Pass lng, lat and timestamp for each anchor and supply roads or use_osm=True.
    Travel options follow compute_stp. The continuous road windows determine
    where a stay of min_activity_minutes fits, without sampling time slices.

    Each WGS84 row represents a reachable road fragment or a stationary point.
    Endpoint times are seconds from the earlier anchor. Read attrs["summary"]
    for metrics including network_length_m and attrs["warnings"] for notices.
    """
    prism = compute_stp(
        start,
        end,
        roads=roads,
        use_osm=use_osm,
        road_search=road_search,
        speed_mode=speed_mode,
        custom_speed=custom_speed,
        min_activity_minutes=min_activity_minutes,
        speed_adjustment=speed_adjustment,
        speed_factor=speed_factor,
        gps=gps,
        time_field=time_field,
        research_area=research_area,
    )
    network = prism.network
    network.attrs["summary"] = {
        key: value
        for key, value in prism.summary.items()
        if key not in ("prism_model", "time_slices")
    }
    network.attrs["warnings"] = prism.warnings
    return network
