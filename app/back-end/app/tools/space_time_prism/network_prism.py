"""Road data, study-area bounds and anchor features for the space-time prism."""

from __future__ import annotations

import math
from typing import Any

import geopandas as gpd
from shapely.geometry import Point

from ...constants import PROCESSED_HEIGHT_FIELD
from .ppa_engine import is_extent_too_large
from .road_network import _parse_timestamps


def _trajectory_points(
    gdf: gpd.GeoDataFrame | None, time_field: str | None
) -> list[tuple[float, float, float]] | None:
    """(lon, lat, t_ms) tuples from a GPS point trajectory, or None."""
    if gdf is None or gdf.empty:
        return None
    pts = gdf[gdf.geometry.notna() & (gdf.geometry.geom_type == "Point")]
    if len(pts) < 2:
        return None
    ts = None
    for tf in ([time_field] if time_field else []) + ["_timestamp", "timestamp", "time"]:
        if tf and tf in pts.columns:
            try:
                ts = _parse_timestamps(pts, tf)
                break
            except Exception:
                continue
    if ts is None or len(ts) != len(pts):
        return None
    return [
        (float(geom.x), float(geom.y), float(t))
        for geom, t in zip(pts.geometry, ts, strict=True)
        if not geom.is_empty
    ]


def _validate_road_extent(
    bbox: tuple[float, float, float, float], mode: str, max_area_km2: float | None
) -> None:
    too_large, area, cap = is_extent_too_large(bbox, mode, max_area_km2)
    if too_large:
        raise ValueError(
            f"The road network extent ({area:,.2f} km²) exceeds the "
            f"{cap:,.2f} km² limit for {mode}. Choose anchors closer in time, "
            "use a slower travel mode, or select a smaller research area."
        )


def _segments_intersecting(roads: gpd.GeoDataFrame, geom) -> gpd.GeoDataFrame:
    """Whole road segments that intersect ``geom``.

    Equivalent to ``roads[roads.intersects(geom)]`` but goes through the GEOS
    STRtree spatial index (bbox prefilter in C, then an ``intersects`` refine on
    only the candidates) instead of evaluating every segment in Python. On a
    ~300k-segment metro network that is the difference between tens of seconds
    and well under a second.
    """
    pos = roads.sindex.query(geom, predicate="intersects")
    return roads.iloc[pos]


def _research_area_geom(research_area: dict | None):
    """Union of the research-area polygons as a single shapely geom (EPSG:4326).

    Returns None when no area is supplied or it carries no usable geometry.
    """
    if not research_area:
        return None
    feats = research_area.get("features")
    if feats is None and research_area.get("type") == "Feature":
        feats = [research_area]
    if not feats:
        return None
    area = gpd.GeoDataFrame.from_features(feats, crs="EPSG:4326")
    geom = area.geometry.union_all()
    return None if geom.is_empty else geom


def _intersect_bbox(
    b1: tuple[float, float, float, float], b2: tuple[float, float, float, float]
) -> tuple[float, float, float, float] | None:
    """Overlap of two (west, south, east, north) boxes, or None if disjoint."""
    west = max(b1[0], b2[0])
    south = max(b1[1], b2[1])
    east = min(b1[2], b2[2])
    north = min(b1[3], b2[3])
    if east <= west or north <= south:
        return None
    return (west, south, east, north)


def _anchor_ellipse_bbox(
    anchor_a: dict,
    anchor_b: dict,
    profile,
    budget_k: float,
    safety: float = 1.15,
) -> tuple[float, float, float, float]:
    """WGS84 bbox of the reachability ellipse with foci A and B.

    A road point x is reachable only when ``straight(A,x) + straight(x,B)`` is
    within the travel budget at top speed, i.e. inside the ellipse with foci
    A, B and string length ``budget_k * v_max``. The true network-reachable set
    is a subset of this ellipse, so downloading its bounding box never clips a
    reachable road — yet it hugs the A–B corridor (semi-minor shrinks as the
    anchors move apart), which is far smaller than padding the A–B box by the
    full reach in every direction.

        a = budget_k * v_max / 2        (semi-major, along A–B)
        c = dist(A, B) / 2              (focal half-distance)
        b = sqrt(a^2 - c^2)             (semi-minor, perpendicular)

    The axis-aligned bbox of that rotated ellipse has half-extents
    ``hx = sqrt((a cosθ)^2 + (b sinθ)^2)`` and ``hy`` symmetrically.
    """
    lat_a, lng_a = float(anchor_a["lat"]), float(anchor_a["lng"])
    lat_b, lng_b = float(anchor_b["lat"]), float(anchor_b["lng"])
    mid_lat = (lat_a + lat_b) / 2.0
    mid_lng = (lng_a + lng_b) / 2.0
    cos_lat = max(0.1, abs(math.cos(math.radians(mid_lat))))

    # A–B vector in metres (local equirectangular around the midpoint).
    dx = (lng_b - lng_a) * 111_320.0 * cos_lat
    dy = (lat_b - lat_a) * 111_320.0
    dist_ab = math.hypot(dx, dy)

    v_max = profile.max_speed_kmh / 3.6
    a = budget_k * v_max / 2.0
    c = dist_ab / 2.0
    # Feasibility is enforced later via the actual network shortest path; here we
    # only need a valid, complete download box, so clamp the degenerate case.
    a = max(a, c + 1.0)
    b = math.sqrt(max(a * a - c * c, 0.0))

    theta = math.atan2(dy, dx)
    cos_t, sin_t = math.cos(theta), math.sin(theta)
    hx = math.hypot(a * cos_t, b * sin_t) * safety
    hy = math.hypot(a * sin_t, b * cos_t) * safety

    d_lng = hx / (111_320.0 * cos_lat)
    d_lat = hy / 111_320.0
    return (mid_lng - d_lng, mid_lat - d_lat, mid_lng + d_lng, mid_lat + d_lat)


def _load_road_network_gdf(options: dict[str, Any]) -> gpd.GeoDataFrame | None:
    """Load supplied roads in WGS84 for the directed road graph."""
    data = options.get("roadNetworkData")
    if isinstance(data, gpd.GeoDataFrame):
        roads = data.to_crs(4326)
        if roads.geometry.name != "geometry":
            roads = roads.rename_geometry("geometry")
    else:
        features = (data or {}).get("features")
        if not features:
            return None
        roads = gpd.GeoDataFrame.from_features(features, crs="EPSG:4326")
    roads = roads[roads.geometry.notna() & ~roads.geometry.is_empty]
    roads = roads[roads.geometry.geom_type.isin(["LineString", "MultiLineString"])].copy()
    return roads if not roads.empty else None


def _anchors_gdf(
    p1: dict, p2: dict, t1: int, t2: int, z_a: float, z_b: float,
) -> gpd.GeoDataFrame:
    """Anchor A and B placed at the trajectory-aligned Z heights."""
    rows = [
        {
            "geometry": Point(float(p1["lng"]), float(p1["lat"]), float(z_a)),
            "_timestamp": float(t1),
            "_time_progress": 0.0,
            PROCESSED_HEIGHT_FIELD: float(z_a),
            "z": float(z_a),
            "anchor_role": "start_anchor",
            "anchor_label": p1.get("label", "Anchor A"),
            "_dataset_type": "prism-anchors",
        },
        {
            "geometry": Point(float(p2["lng"]), float(p2["lat"]), float(z_b)),
            "_timestamp": float(t2),
            "_time_progress": 1.0,
            PROCESSED_HEIGHT_FIELD: float(z_b),
            "z": float(z_b),
            "anchor_role": "end_anchor",
            "anchor_label": p2.get("label", "Anchor B"),
            "_dataset_type": "prism-anchors",
        },
    ]
    return gpd.GeoDataFrame(rows, crs="EPSG:4326")
