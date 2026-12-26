"""Continuous road time windows for the Network + Hull prism."""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, replace

import geopandas as gpd
import numpy as np
from pyproj import Transformer
from shapely import Point, intersects, linestrings, multilinestrings

from .adaptive import MAX_EDGES, AdaptiveCoverage
from .network_prism import (
    _anchor_ellipse_bbox,
    _intersect_bbox,
    _load_road_network_gdf,
    _research_area_geom,
    _segments_intersecting,
    _trajectory_points,
    _validate_road_extent,
)
from .ppa_engine import (
    bounded_dijkstra,
    extent_area_km2,
    fetch_or_cache_osm_roads,
    make_mode_profile,
)
from .ppa_engine.graph_build import Graph, build_road_graph
from .ppa_engine.osm_cache import osm_cache_note
from .ppa_engine.profiles import parse_maxspeed_kmh
from .ppa_engine.snap import EdgeIndex, SnapResult, snap_origin_to_graph
from .ppa_engine.speed_adjust import calibration_samples, resolve_speed_factor, speed_factor_bound
from .road_network import _auto_utm_crs

EPS = 1e-6

# Display metadata only. Keep ramps at the same tier as their parent road.
_ROAD_TIERS = {
    "motorway": 1, "trunk": 1, "primary": 2, "secondary": 3, "tertiary": 4,
    "residential": 5, "living_street": 5, "unclassified": 5, "service": 6, "track": 6,
}


def _road_tier(graph, edge):
    highway = (graph.edge_highway[edge] or "").lower().removesuffix("_link")
    return _ROAD_TIERS.get(highway, 4)


def _travel_box(p1, p2, profile, cutoff, factor_bound):
    fastest = {"transit": 30, "custom": profile.default_kmh}.get(
        profile.mode, profile.max_speed_kmh
    )
    bound = replace(profile, max_speed_kmh=fastest * factor_bound)
    box = _anchor_ellipse_bbox(p1, p2, bound, cutoff)
    # A tight or zero travel budget may put the nearest road outside the ellipse.
    pad = profile.max_snap_m / 110_000
    dx = pad / max(0.1, math.cos(math.radians((p1["lat"] + p2["lat"]) / 2)))
    box = box[0] - dx, box[1] - pad, box[2] + dx, box[3] + pad
    # Free snaps can shorten the distance between the foci. In a tight
    # corridor the resulting lateral reach can exceed the snap padding.
    # By the triangle inequality the two offsets add at most 2r to
    # the ellipse's string length. This changes only the download box.
    extra = 2 * profile.max_snap_m / (bound.max_speed_kmh / 3.6)
    west, south, east, north = _anchor_ellipse_bbox(
        p1, p2, bound, cutoff + extra, safety=1.05
    )
    box = min(box[0], west), min(box[1], south), max(box[2], east), max(box[3], north)
    return box


def _roads(p1, p2, opts, profile, cutoff, area, warnings, factor_bound):
    cap = opts.get("maxAnalysisAreaKm2")
    if opts.get("roadNetworkData") is not None:
        roads = _load_road_network_gdf({"roadNetworkData": opts["roadNetworkData"]})
    elif opts.get("autoDownloadOSM", True):
        box = _travel_box(p1, p2, profile, cutoff, factor_bound)
        if area is not None:
            box = _intersect_bbox(box, area.bounds)
            if box is None:
                raise ValueError("The selected anchors lie outside the research area.")
            warnings.append(
                f"Clipped OSM download extent to the research area "
                f"({extent_area_km2(box):.1f} km²)."
            )
        _validate_road_extent(box, profile.mode, cap)
        source = []
        roads = fetch_or_cache_osm_roads(box, f"directed-{profile.mode}", source_out=source)
        if roads is None:
            raise ValueError(
                "OSM coverage is incomplete — missing road data could not be downloaded."
            )
        note = osm_cache_note(roads, source[0] if source else "")
        if note:
            warnings.append(note)
    else:
        roads = None
    if roads is None or roads.empty:
        raise ValueError("No roads available. Check the supplied network or OSM availability.")
    if area is not None:
        roads = _segments_intersecting(roads, area)
        if roads.empty:
            raise ValueError("No roads intersect the research area.")
    if opts.get("roadNetworkData") is not None:
        _validate_road_extent(tuple(roads.total_bounds), profile.mode, cap)
    return roads


def _costs(tags, profile):
    """Return seconds per metre for both ways, or None for an excluded way."""
    mode = profile.mode
    access = {
        "walking": ("foot",),
        "cycling": ("bicycle", "vehicle"),
        "driving": ("motor_vehicle", "vehicle"),
        "transit": ("bus", "motor_vehicle", "vehicle"),
    }.get(mode, ())
    permission = next((tags[k] for k in (*access, "access") if tags.get(k)), "")
    if permission in ("no", "private"):
        return None
    hwy = tags.get("highway")
    if profile.is_excluded(hwy) or hwy in ("construction", "proposed"):
        return None
    oneway = tags.get("oneway")
    if not oneway and (tags.get("junction") == "roundabout" or hwy == "motorway"):
        oneway = "yes"
    if mode == "walking":
        oneway = tags.get("oneway:foot")
    elif mode == "cycling":
        oneway = tags.get("oneway:bicycle") or oneway

    def cost(direction):
        speed = profile.speed_for_highway(hwy)
        if mode == "driving":
            limit = parse_maxspeed_kmh(tags.get(f"maxspeed:{direction}"))
            if not limit or not math.isfinite(limit):
                limit = parse_maxspeed_kmh(tags.get("maxspeed"))
            if limit and math.isfinite(limit) and limit > 0:
                speed = min(limit, profile.max_speed_kmh)
        return 3.6 / speed

    return (
        math.inf if oneway in ("-1", "-1.0", "reverse") else cost("forward"),
        math.inf if oneway in ("yes", "true", "1", "1.0") else cost("backward"),
    )


def _split_graph(graph, snaps, costs, factor):
    """Split each snapped edge once, even when both anchors share its interior."""
    cuts = defaultdict(dict)
    ids = []
    edges = []

    def node(x, y):
        graph.xs.append(x)
        graph.ys.append(y)
        return len(graph.xs) - 1

    for snap in snaps:
        e, f = snap.edge_id, snap.fraction
        if f < 1e-10:
            n = graph.edge_u[e]
        elif f > 1 - 1e-10:
            n = graph.edge_v[e]
        else:
            if f not in cuts[e]:
                cuts[e][f] = node(snap.snap_x, snap.snap_y)
            n = cuts[e][f]
        ids.append(n)

    # This graph belongs to just this request. Never mutate the legacy graph cache.
    graph.adj = [[] for _ in graph.xs]
    rev = Graph(xs=graph.xs, adj=[[] for _ in graph.xs])
    for e, source in enumerate(graph.edge_source_id):
        fw, bw = costs[source]
        if e not in cuts:
            scale = graph.edge_length_m[e] / factor
            edges.append((graph.edge_u[e], graph.edge_v[e], fw * scale, bw * scale, e))
            continue
        parts = [(0, graph.edge_u[e]), *sorted(cuts.get(e, {}).items()), (1, graph.edge_v[e])]
        for (a, u), (b, v) in zip(parts, parts[1:], strict=False):
            scale = (b - a) * graph.edge_length_m[e] / factor
            edges.append((u, v, fw * scale, bw * scale, e))
    for j, (u, v, fw, bw, _) in enumerate(edges):
        for x, y, cost in ((u, v, fw), (v, u, bw)):
            if math.isfinite(cost):
                graph.adj[x].append((y, cost, j))
                rev.adj[y].append((x, cost, j))
    return ids, edges, rev


def window_parts(au, av, bu, bv, fw, bw, budget, activity):
    """Fractional intervals with affine earliest-arrival and latest-departure.

    Each search can enter a two-way link from either end. On a one-way link,
    the unavailable direction contributes no route, even at the other endpoint.
    """

    def routes(left, right, forward, backward):
        lines = []
        if math.isfinite(left + forward):
            lines.append((left, forward))
        if math.isfinite(right + backward):
            lines.append((right + backward, -backward))
        return lines

    first = routes(au, av, fw, bw)
    last = routes(bu, bv, bw, fw)
    if not first or not last:
        return
    breaks = {0.0, 1.0}
    for lines in [first, last]:
        if len(lines) == 2:
            (a, m), (b, n) = lines
            s = (b - a) / (m - n)
            if 1e-10 < s < 1 - 1e-10:
                breaks.add(s)

    def bounds(s):
        earliest = min(a + m * s for a, m in first)
        latest = budget - min(a + m * s for a, m in last)
        return max(0.0, earliest), min(budget, latest)

    split = sorted(breaks)
    for left, right in zip(split, split[1:], strict=False):
        el, ll = bounds(left)
        er, lr = bounds(right)
        a, b = ll - el - activity, lr - er - activity
        if max(a, b) < -EPS:
            continue
        if min(a, b) < -EPS:
            cut = left + (right - left) * min(1, max(0, a / (a - b)))
            if a < 0:
                left = cut
                el, ll = bounds(left)
            else:
                right = cut
                er, lr = bounds(right)
        if right - left > 1e-10:
            yield left, right, el, max(el, ll), er, max(er, lr)


def _features(graph, edges, candidates, da, db, budget, activity, area):
    """Batch exact subsegments, keeping the coordinate and window arrays parallel."""
    chunks, coords, windows = [], [], []
    length = 0.0

    def flush():
        nonlocal length
        xy = np.array(coords)
        lon, lat = graph.metric_to_wgs84.transform(xy[:, :, 0], xy[:, :, 1])
        lines = linestrings(np.stack([lon, lat], axis=-1))
        times = list(windows)
        if area is not None:
            keep = intersects(area, lines)
            lines = lines[keep]
            times = [t for t, ok in zip(times, keep, strict=True) if ok]
            xy = xy[keep]
        if times:
            length += float(np.linalg.norm(xy[:, 1] - xy[:, 0], axis=1).sum())
            chunks.append(
                {
                    "geometry": multilinestrings(lines),
                    "_dataset_type": "network-pna",
                    "windows_sec": times,
                    "road_tiers": [_road_tier(graph, w[4]) for w in times],
                }
            )
        coords.clear()
        windows.clear()

    for i in sorted(candidates):
        u, v, fw, bw, source = edges[i]
        x, y = graph.xs[u], graph.ys[u]
        dx, dy = graph.xs[v] - x, graph.ys[v] - y
        for left, right, el, ll, er, lr in window_parts(
            da[u], da[v], db[u], db[v], fw, bw, budget, activity
        ):
            coords.append([(x + left * dx, y + left * dy), (x + right * dx, y + right * dy)])
            windows.append([el, ll, er, lr, source])
            if len(coords) == 2048:
                flush()
    if coords:
        flush()
    return chunks, length


@dataclass
class _Search:
    graph: Graph
    edges: list
    candidates: set[int]
    da: list[float]
    db: list[float]
    start: int
    end: int
    snaps: list[SnapResult]
    factor: float
    note: str | None


def _route(roads, p1, p2, profile, adjustment, points, midpoint, cutoff):
    keys = {
        "highway",
        "junction",
        "oneway",
        "oneway:foot",
        "oneway:bicycle",
        "access",
        "motor_vehicle",
        "vehicle",
        "bicycle",
        "foot",
        "bus",
        "maxspeed",
        "maxspeed:forward",
        "maxspeed:backward",
    }
    fields = [k for k in roads.columns if k.lower() in keys]
    if fields:
        tags = roads[fields].astype("string").fillna("")
        costs = [
            _costs(
                {k.lower(): v.strip().lower() for k, v in zip(fields, row, strict=True)}, profile
            )
            for row in tags.itertuples(index=False, name=None)
        ]
    else:
        # A geometry-only GeoJSON network uses default speeds on bidirectional roads.
        costs = [_costs({}, profile)] * len(roads)
    ids = [i for i, cost in enumerate(costs) if cost is not None]
    crs = _auto_utm_crs((p1["lng"] + p2["lng"]) / 2, (p1["lat"] + p2["lat"]) / 2)
    graph = build_road_graph(
        roads.iloc[ids], crs, profile, maxspeed_col="__unused", adjacency=False
    )
    if not graph.n_edges:
        raise ValueError("There are no usable roads for this travel mode.")
    if graph.n_edges > MAX_EDGES:
        raise ValueError("Road network too large. Reduce the time budget or research area.")
    index = EdgeIndex(graph)
    anchors = [p1, p2]
    snaps = []
    for label, anchor in zip("AB", anchors, strict=True):
        snap = snap_origin_to_graph(graph, anchor["lng"], anchor["lat"], profile.max_snap_m, index)
        if snap is None:
            raise ValueError(f"Anchor {label} is over {profile.max_snap_m:g} m from a usable road.")
        snaps.append(snap)

    factor, note = resolve_speed_factor(
        adjustment,
        graph=graph,
        edge_index=index,
        profile=profile,
        trajectory_points=points,
        window_mid_ms=midpoint,
        anchor_lon=p1["lng"],
    )
    del index
    (start, end), edges, reverse = _split_graph(graph, snaps, [costs[i] for i in ids], factor)
    da, ca = bounded_dijkstra(graph, [(start, 0)], cutoff + EPS)
    db, cb = bounded_dijkstra(reverse, [(end, 0)], cutoff + EPS)
    # Only the node coordinates and road classes are needed to emit the prism.
    graph.adj.clear()
    return _Search(graph, edges, ca & cb, da, db, start, end, snaps, factor, note)


def directed_outputs(p1, p2, budget, activity, opts, data, time_field):
    mode = opts.get("speedMode", "walking")
    profile = make_mode_profile(mode, opts.get("customSpeed", 5))
    if mode == "transit":
        profile = replace(profile, excluded=make_mode_profile("driving").excluded)
    cutoff = budget - activity
    area = _research_area_geom(opts.get("_researchArea"))
    warnings = []
    adjustment = {} if mode == "custom" else opts
    midpoint = (p1["timestamp"] + p2["timestamp"]) / 2
    points = (_trajectory_points(data, time_field)
              if str(adjustment.get("speedAdjustment")).lower() == "auto" else None)
    bound = speed_factor_bound(adjustment, profile, len(points or ()), midpoint, p1["lng"])
    adaptive = (
        opts.get("roadSearch") == "adaptive" and mode == "driving"
        and area is None and opts.get("roadNetworkData") is None
        and opts.get("autoDownloadOSM", True)
    )
    coverage = None
    if adaptive:
        crs = _auto_utm_crs((p1["lng"] + p2["lng"]) / 2, (p1["lat"] + p2["lat"]) / 2)
        project = Transformer.from_crs(4326, crs, always_xy=True).transform
        direct = math.dist(*(project(p["lng"], p["lat"]) for p in (p1, p2)))
        if direct > cutoff * profile.max_speed_kmh * bound / 3.6 + 2 * profile.max_snap_m + EPS:
            raise ValueError("No directed route fits the travel budget, even at maximum speed.")
        matches = []
        if points and bound > 1:
            unproject = Transformer.from_crs(crs, 4326, always_xy=True).transform
            matches = [unproject(x, y) for x, y, _ in calibration_samples(points, project, profile)]
        coverage = AdaptiveCoverage(p1, p2, _travel_box(p1, p2, profile, cutoff, bound),
                                    opts, matches)

    roads = (coverage.load(fetch_or_cache_osm_roads) if coverage else
             _roads(p1, p2, opts, profile, cutoff, area, warnings, bound))
    while True:
        search = _route(roads, p1, p2, profile, adjustment, points, midpoint, cutoff)
        if not coverage or not coverage.expand(
            search.graph, search.start, search.end, search.da, search.db,
            cutoff + EPS, profile.max_speed_kmh * search.factor / 3.6,
        ):
            break
        expanded = coverage.load(fetch_or_cache_osm_roads)
        # All candidate cells are now covered. Returning only previously known
        # ways (including identical tags) leaves the frontier unchanged.
        if expanded.equals(roads):
            roads = expanded
            break
        roads = expanded
        del search

    if not math.isfinite(search.da[search.end]):
        raise ValueError(
            "No directed route fits the travel budget. "
            "Check the travel mode, anchor order, time window and minimum activity."
        )
    coverage_info = coverage.finish(roads, warnings) if coverage else {}
    graph = search.graph
    endpoints = [graph.metric_to_wgs84.transform(graph.xs[i], graph.ys[i])
                 for i in (search.start, search.end)]
    rows, length = _features(graph, search.edges, search.candidates, search.da, search.db,
                             budget, activity, area)
    if not rows and search.start == search.end:
        rows.append(
            {
                "_dataset_type": "network-pna",
                "geometry": Point(endpoints[0]),
                "windows_sec": [[0, budget]],
            }
        )
    if not rows:
        raise ValueError("No feasible road intervals inside the research area.")
    out = gpd.GeoDataFrame(rows, crs=4326)
    if search.note:
        warnings.append(search.note)
    if mode == "transit":
        warnings.append("Transit is a road proxy at 30 km/h before adjustment, without schedules.")
    out.attrs["warnings"] = warnings
    metrics = {
        **coverage_info,
        "shortest_path_sec": search.da[search.end],
        "speed_factor": search.factor,
        "network_length_m": length,
        "snap_a_m": search.snaps[0].distance_m,
        "snap_b_m": search.snaps[1].distance_m,
        "access_sec": 0.0,
    }
    return [out], metrics, endpoints
