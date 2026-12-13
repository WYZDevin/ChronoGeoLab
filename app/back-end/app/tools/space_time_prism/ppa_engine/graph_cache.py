"""Session-level cache for built road graphs + spatial indices.

Per PPA_ESTIMATION.md §24: even though the backend is stateless from the
user-data perspective, an in-process cache avoids rebuilding the same graph
when an interactive client (the prism explorer) rapidly re-runs the same
query while dragging sliders.

Cache key fingerprint includes:
    mode + profile signature  — different modes traverse the network differently
    metric CRS                — graph nodes are stored in this CRS
    road fingerprint          — complete geometry + routing attributes

We never identity-compare the road dict because Flask deserialises a fresh
copy per request. The fingerprint covers all geometry and routing attributes, including refreshed
road speed limits, and is stable across re-serialisation.

LRU eviction caps memory growth — recent graphs win.
"""
from __future__ import annotations

import logging
from collections import OrderedDict
from typing import Optional

import geopandas as gpd

from .graph_build import Graph, build_road_graph
from .osm_cache import road_content_hash
from .profiles import ModeProfile
from .snap import EdgeIndex


logger = logging.getLogger(__name__)


_MAX_ENTRIES = 8


# (key) -> (Graph, EdgeIndex)
_cache: "OrderedDict[tuple, tuple[Graph, EdgeIndex]]" = OrderedDict()


def _fingerprint_roads(roads_wgs84: gpd.GeoDataFrame) -> tuple:
    """Content fingerprint; refreshed coordinates or speed tags invalidate the graph."""
    columns = sorted(c for c in roads_wgs84.columns if c.lower() in ("highway", "maxspeed"))
    return (len(roads_wgs84), road_content_hash(roads_wgs84, columns))


def _profile_signature(profile: ModeProfile) -> tuple:
    return (profile.mode, profile.default_kmh, profile.max_speed_kmh)


def get_or_build_graph(
    roads_wgs84: gpd.GeoDataFrame,
    metric_crs: str,
    profile: ModeProfile,
) -> tuple[Graph, EdgeIndex]:
    """Return a cached (graph, edge_index) pair or build + cache a new one."""
    key = (
        metric_crs,
        _profile_signature(profile),
        _fingerprint_roads(roads_wgs84),
    )
    hit = _cache.get(key)
    if hit is not None:
        # Move to end — LRU touch
        _cache.move_to_end(key)
        logger.debug("ppa graph cache hit: %d nodes / %d edges", hit[0].n_nodes, hit[0].n_edges)
        return hit

    graph = build_road_graph(roads_wgs84, metric_crs, profile)
    edge_index = EdgeIndex(graph) if graph.n_edges else EdgeIndex(graph)
    _cache[key] = (graph, edge_index)

    # Evict oldest entries above cap
    while len(_cache) > _MAX_ENTRIES:
        evicted_key, _ = _cache.popitem(last=False)
        logger.debug("ppa graph cache evicted entry: %s", evicted_key[:2])

    logger.debug("ppa graph cache miss: built %d nodes / %d edges", graph.n_nodes, graph.n_edges)
    return graph, edge_index


def clear_cache() -> None:
    """Wipe the cache — used by tests."""
    _cache.clear()


def cache_size() -> int:
    return len(_cache)


def cache_stats() -> dict:
    """Snapshot for debugging."""
    return {
        "entries": len(_cache),
        "capacity": _MAX_ENTRIES,
        "keys": [k[:2] for k in _cache.keys()],
    }


def _peek_key(roads_wgs84: gpd.GeoDataFrame, metric_crs: str, profile: ModeProfile) -> Optional[tuple]:
    """Test helper — return the key without touching LRU order."""
    return (
        metric_crs,
        _profile_signature(profile),
        _fingerprint_roads(roads_wgs84),
    )
