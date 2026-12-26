"""Demand-driven road coverage for a directed driving prism.

Only successful OSM requests establish coverage. A tile is a search unit, never
a geometry clip: all vertices on a returned way are available for routing.
"""

from __future__ import annotations

import math

import numpy as np
from shapely import get_num_coordinates, get_num_geometries

from .ppa_engine.extent import extent_area_km2
from .ppa_engine.osm_cache import BBox, merge_road_frames, osm_cache_note
from .road_network import CoverageLimit, DownloadBudget

MARGIN_KM = 10.0
TILE_KM = 20.0
MAX_BATCH_KM2 = 1_200
MAX_BATCHES = 96
MAX_EDGES = 2_000_000


def _axis(low, high, a, b, scale):
    """Place grid lines at the seed boundaries, then subdivide long intervals."""
    start = max(low, min(a, b) - MARGIN_KM / scale)
    stop = min(high, max(a, b) + MARGIN_KM / scale)
    cuts = [low]
    for end in (start, stop, high):
        count = math.ceil((end - cuts[-1]) * scale / TILE_KM)
        if count > 0:
            cuts.extend(np.linspace(cuts[-1], end, count + 1)[1:].tolist())
    return np.asarray(cuts), slice(cuts.index(start), cuts.index(stop))


class AdaptiveCoverage:
    def __init__(self, a, b, envelope: BBox, opts, calibration_points=None):
        west, south, east, north = envelope
        if west < -180 or east > 180 or south < -90 or north > 90:
            raise CoverageLimit("the search crosses the date line or a pole")
        self.km_lon = 111 * max(0.1, math.cos(math.radians((a["lat"] + b["lat"]) / 2)))
        self.x, cols = _axis(west, east, a["lng"], b["lng"], self.km_lon)
        self.y, rows = _axis(south, north, a["lat"], b["lat"], 111)
        self.covered = np.zeros((len(self.y) - 1, len(self.x) - 1), dtype=bool)
        self.pending = np.zeros_like(self.covered)
        self.pending[rows, cols] = True
        if calibration_points:
            # Include the GPS matching neighbourhood before measuring any travel times.
            lon, lat = np.asarray(calibration_points).T
            self.pending |= self._cells(lon, lat, buffer_km=0.15)
        self.cap = opts.get("maxAnalysisAreaKm2")
        self.progress = opts.get("_roadProgress")
        self.budget = DownloadBudget()
        self.boxes: list[BBox] = []
        self.area = 0.0
        self.round = 0
        self.sources = []
        self.frames = []

    def _cells(self, lon, lat, buffer_km):
        # Query both sides of a seam, including vertices rounded onto a grid line.
        cells = np.zeros_like(self.covered)
        for dx in (-buffer_km, 0, buffer_km):
            i = np.searchsorted(self.x, lon + dx / self.km_lon) - 1
            for dy in (-buffer_km, 0, buffer_km):
                j = np.searchsorted(self.y, lat + dy / 111) - 1
                valid = (i >= 0) & (j >= 0) & (i < cells.shape[1]) & (j < cells.shape[0])
                cells[j[valid], i[valid]] = True
        return cells

    def _batches(self):
        """Pack adjacent selected cells without filling holes or reloading water."""
        todo = self.pending.copy()
        for j, i in zip(*np.where(self.pending), strict=True):
            if not todo[j, i]:
                continue
            end = i + 1
            top = j + 1

            def bounds(col, row, west=self.x[i], south=self.y[j]):
                return (west, south, self.x[col], self.y[row])

            while (end < todo.shape[1] and todo[j, end]
                   and extent_area_km2(bounds(end + 1, top)) <= MAX_BATCH_KM2):
                end += 1
            while (top < todo.shape[0] and todo[top, i:end].all()
                   and extent_area_km2(bounds(end, top + 1)) <= MAX_BATCH_KM2):
                top += 1
            todo[j:top, i:end] = False
            yield tuple(map(float, bounds(end, top)))

    def report(self, phase, next_box=None):
        self.budget.seconds_left()
        if callable(self.progress):
            self.progress({
                "phase": phase, "round": self.round, "boxes": list(self.boxes),
                "areaKm2": self.area, "nextBox": next_box,
            })

    def load(self, fetch):
        self.round += 1
        for box in self._batches():
            size = extent_area_km2(box)
            if self.cap is not None and self.area + size > self.cap:
                raise CoverageLimit(f"requested area limit of {self.cap:,.2f} km² reached")
            if len(self.boxes) >= MAX_BATCHES:
                raise CoverageLimit("road query batch limit reached")
            self.report("loading", box)
            roads = fetch(box, "directed-driving", source_out=self.sources, budget=self.budget)
            if roads is None:
                raise CoverageLimit("OSM download failed or was partial")
            self.boxes.append(box)
            self.area += size
            if not roads.empty:
                self.frames.append(roads)
        self.covered |= self.pending
        self.report("checking")
        if not self.frames:
            raise ValueError("No roads near the anchors. Check the anchor locations.")
        # Retain all successfully fetched ways even after memory cache eviction.
        def newest(frame):
            return max((p["downloaded_at"] for p in frame.attrs.get("osm_provenance", [])),
                       default="")

        roads = merge_road_frames(sorted(self.frames, key=newest, reverse=True))
        # Before projecting, building Python adjacency lists or indexing the graph.
        geom = roads.geometry.array
        if (get_num_coordinates(geom) - get_num_geometries(geom)).sum() > MAX_EDGES:
            raise CoverageLimit(f"road network exceeds {MAX_EDGES:,} segments")
        return roads

    def expand(self, graph, start, end, da, db, cutoff, speed_mps):
        """Can a feasible trip use a yet-unseen road?

        Its first missing way must connect at a vertex outside the queried
        cells. The prefix to that vertex is already known. Travel from there
        to snapped B takes at least Euclidean distance / maximum legal speed.
        Also test the reverse search, so a return through a different one-way
        road never requires an already-complete A-to-B path in the seed.
        """
        if self.covered.all():
            return False
        x = np.asarray(graph.xs)
        y = np.asarray(graph.ys)
        possible = np.asarray(da) + np.hypot(x - x[end], y - y[end]) / speed_mps <= cutoff
        possible |= np.asarray(db) + np.hypot(x - x[start], y - y[start]) / speed_mps <= cutoff
        lon, lat = graph.metric_to_wgs84.transform(x[possible], y[possible])
        self.pending = self._cells(lon, lat, buffer_km=0.001) & ~self.covered
        return self.pending.any()

    def finish(self, roads, warnings):
        self.report("solving")
        network = any(s in ("network", "expanded") for s in self.sources)
        cache = any(s != "network" for s in self.sources)
        source = ("expanded" if cache else "network") if network else "memory-extent"
        note = osm_cache_note(roads, source)
        if note:
            warnings.append(note)
        return {
            "road_search": "adaptive", "coverage_status": "complete",
            "coverage_area_km2": self.area, "coverage_rounds": self.round,
            "coverage_boxes": self.boxes,
        }
