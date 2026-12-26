"""Shared road graphs, routing, snapping, reachability and cache helpers."""
from __future__ import annotations

from .dijkstra import DijkstraWorkspace, bounded_dijkstra
from .extent import (
    clear_osm_cache,
    compute_padded_extent,
    extent_area_km2,
    fetch_or_cache_osm_roads,
    is_extent_too_large,
)
from .graph_build import Graph, build_road_graph
from .graph_cache import clear_cache, get_or_build_graph
from .profiles import ModeProfile, make_mode_profile
from .reachability import OriginPPAResult, PPAFeature, compute_origin_ppa
from .snap import SnapResult, snap_origin_to_graph

__all__ = [
    "Graph",
    "build_road_graph",
    "get_or_build_graph",
    "clear_cache",
    "ModeProfile",
    "make_mode_profile",
    "SnapResult",
    "snap_origin_to_graph",
    "bounded_dijkstra",
    "DijkstraWorkspace",
    "compute_origin_ppa",
    "OriginPPAResult",
    "PPAFeature",
    "compute_padded_extent",
    "extent_area_km2",
    "is_extent_too_large",
    "fetch_or_cache_osm_roads",
    "clear_osm_cache",
]
