"""Analysis extent computation + cached OSM download.

Per PPA_ESTIMATION.md §6, §7, §21, §24:

    R = (T - A) / 2
    buffer_m = max_speed_mps × R × safety_factor

Origins must be covered, the user-visible extent should be covered, and a
travel buffer is added so a route briefly leaving the visible extent still
finds the correct shortest path.

OSM downloads use the expandable geographic coverage cache in osm_cache.py.
"""
from __future__ import annotations

from .osm_cache import (
    clear_osm_cache as clear_osm_cache,
)
from .osm_cache import (
    fetch_or_cache_osm_roads as fetch_or_cache_osm_roads,
)
from .osm_cache import (
    osm_cache_size as osm_cache_size,
)
from .profiles import ModeProfile

# Auto-download area cap (handbook §25). These bound how much OSM road data an
# interactive prism will pull *and build into a graph* per request — too large
# and the Overpass download + graph build + per-edge math grind for minutes.
# The two-anchor prism rejects requests above the cap before loading OSM roads
# or building a graph. Callers can specify a finite ``options.maxAnalysisAreaKm2``.
# Faster modes reach much farther in the same time budget, so their caps are
# larger. Vehicle modes (driving/transit) download only the through-road network
# (see road_network._DOWNLOAD_HIGHWAYS), so a large extent is still a modest
# download — their caps are sized for a realistic ~1.5 h trip.
MAX_ANALYSIS_AREA_KM2 = {
    "walking": 1_500.0,
    "cycling": 4_000.0,
    "transit": 15_000.0,
    "driving": 25_000.0,
}


def compute_padded_extent(
    origin_lons,
    origin_lats,
    profile: ModeProfile,
    cutoff_sec: float,
    safety_factor: float = 1.2,
    anchor_a: dict | None = None,
    anchor_b: dict | None = None,
) -> tuple[float, float, float, float]:
    """Bounding box (west, south, east, north) in WGS84 with a travel buffer.

    Covers all origins + both anchors and pads by the maximum reachable distance
    at the profile's top speed within cutoff_sec.
    """
    import numpy as np

    lons = list(np.asarray(origin_lons, dtype=float).flatten())
    lats = list(np.asarray(origin_lats, dtype=float).flatten())
    if anchor_a is not None:
        lons.append(float(anchor_a["lng"]))
        lats.append(float(anchor_a["lat"]))
    if anchor_b is not None:
        lons.append(float(anchor_b["lng"]))
        lats.append(float(anchor_b["lat"]))
    if not lons:
        raise ValueError("compute_padded_extent: no points supplied")

    min_lng, max_lng = min(lons), max(lons)
    min_lat, max_lat = min(lats), max(lats)

    max_speed_mps = profile.max_speed_kmh / 3.6
    buffer_m = max_speed_mps * max(0.0, cutoff_sec) * safety_factor
    # 1 degree latitude ≈ 111 km; longitude shrinks with cos(lat).
    avg_lat = (min_lat + max_lat) / 2.0
    cos_lat = max(0.1, abs(_cos_deg(avg_lat)))
    buffer_lat_deg = buffer_m / 111_000.0
    buffer_lng_deg = buffer_m / (111_000.0 * cos_lat)

    return (
        min_lng - buffer_lng_deg,
        min_lat - buffer_lat_deg,
        max_lng + buffer_lng_deg,
        max_lat + buffer_lat_deg,
    )


def extent_area_km2(bbox: tuple[float, float, float, float]) -> float:
    """Approximate area of a WGS84 bbox in km²."""
    west, south, east, north = bbox
    avg_lat = (north + south) / 2.0
    cos_lat = max(0.1, abs(_cos_deg(avg_lat)))
    dx_km = (east - west) * 111.0 * cos_lat
    dy_km = (north - south) * 111.0
    return max(0.0, dx_km) * max(0.0, dy_km)


def is_extent_too_large(
    bbox: tuple[float, float, float, float],
    mode: str,
    cap_override_km2: float | None = None,
) -> tuple[bool, float, float]:
    """Return (too_large, actual_km2, cap_km2).

    ``cap_override_km2`` lets callers raise (or lower) the per-mode cap for
    a single request, e.g. via ``options.maxAnalysisAreaKm2``.
    """
    cap = (
        float(cap_override_km2)
        if cap_override_km2 is not None and 0 < cap_override_km2 < float("inf")
        else MAX_ANALYSIS_AREA_KM2.get(mode, MAX_ANALYSIS_AREA_KM2["walking"])
    )
    area = extent_area_km2(bbox)
    return area > cap, area, cap


def _cos_deg(deg: float) -> float:
    import math
    return math.cos(math.radians(deg))
