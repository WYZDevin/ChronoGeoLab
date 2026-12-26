"""Allocate eligible trajectory time to sparse Cube cells and ground footprints."""

from bisect import bisect_left, bisect_right
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from itertools import pairwise
from math import ceil, floor

import geopandas as gpd
import numpy as np
from shapely import get_parts, intersects_xy, prepare
from shapely.geometry import LineString, Point, Polygon

from app.constants import PROCESSED_HEIGHT_FIELD
from app.models import ExposureSamples, SpaceTimeCubeOptions

from .cube_exposure import (
    Exposure,
    Indicator,
    exposure_color_rgba,
    exposure_report,
    indicator_unit,
    plan_id,
    sample_segments,
    sampling_plan,
)
from .cube_intervals import XY, Presence, Segment


@dataclass
class PresenceGrid:
    x0: float
    y0: float
    dx: float
    dy: float
    cols: int
    rows: int
    edges: np.ndarray
    centers_ms: list[int]
    ranges: list[str]
    height: float

    def cell(self, xy: XY) -> tuple[int, int]:
        return (
            min(self.cols - 1, max(0, floor((xy[0] - self.x0) / self.dx))),
            min(self.rows - 1, max(0, floor((xy[1] - self.y0) / self.dy))),
        )

    def index(self, time: float) -> int:
        return min(len(self.ranges) - 1, max(0, bisect_right(self.edges, time) - 1))

    def polygon(self, col: int, row: int, z: float) -> Polygon:
        x, y = self.x0 + col * self.dx, self.y0 + row * self.dy
        return Polygon(
            [(x, y, z), (x + self.dx, y, z), (x + self.dx, y + self.dy, z), (x, y + self.dy, z)]
        )

    def cuts(self, piece: Segment) -> list[float]:
        # Work in fractions along a straight segment to avoid rounding
        # small differences between large Unix timestamps at every crossing.
        cuts = {0.0, 1.0}
        for axis, origin, step in [(0, self.x0, self.dx), (1, self.y0, self.dy)]:
            a = (piece.a[axis] - origin) / step
            b = (piece.b[axis] - origin) / step
            for edge in range(floor(min(a, b)) + 1, ceil(max(a, b))):
                cuts.add((edge - a) / (b - a))
        result = [0.0]
        for value in sorted(cuts):
            if value - result[-1] > 1e-12 and value < 1 - 1e-12:
                result.append(value)
        return [*result, 1.0]


@dataclass
class Cell:
    count: int = 0
    seconds: float = 0.0
    people: set[str] = field(default_factory=set)

    exposure: Exposure = field(default_factory=Exposure)

    def properties(self, measure: str, indicator: Indicator | None) -> dict:
        return {
            "count": self.count,
            "person_minutes": self.seconds / 60,
            "unique_individuals": len(self.people),
            "cube_measure": measure,
            **(self.exposure.cell_properties(indicator) if indicator else {}),
        }


def _clip(segment: Segment, mask):
    if mask is None:
        yield segment
    elif segment.a == segment.b:
        if intersects_xy(mask, *segment.a):
            yield segment
    else:
        line = LineString([segment.a, segment.b])
        for part in get_parts(line.intersection(mask)):
            if part.geom_type != "LineString" or not part.length:
                continue
            lo, hi = sorted(
                line.project(Point(xy), normalized=True) for xy in (part.coords[0], part.coords[-1])
            )
            dt = segment.end - segment.start
            start, end = segment.start + dt * lo, segment.start + dt * hi
            if end > start:
                yield segment.clip(start, end)


def _iso(seconds: float) -> str:
    return datetime.fromtimestamp(seconds, tz=UTC).isoformat()


def presence_outputs(
    presence: Presence,
    grid: PresenceGrid,
    opts: SpaceTimeCubeOptions,
    area: dict | None,
    readings: ExposureSamples | None = None,
) -> list[gpd.GeoDataFrame]:
    mask = None
    if area:
        features = area.get("features") if area.get("type") == "FeatureCollection" else [area]
        if features:
            mask = gpd.GeoDataFrame.from_features(features, crs=4326).geometry.union_all()
            prepare(mask)
    parts = (part for segment in presence.segments for part in _clip(segment, mask))
    indicator = None
    if opts.cubeMeasure == "dynamic_exposure":
        samples = sample_segments(parts, opts)
        if readings is None:
            preview = gpd.GeoDataFrame(geometry=[], crs=4326)
            preview.attrs["exposurePlan"] = sampling_plan(samples, opts)
            return [preview]
        readings = ExposureSamples.model_validate(readings)
        if readings.planId != plan_id(samples, opts) or len(readings.values) != len(samples):
            raise ValueError("Exposure samples do not match the current sampling plan.")
        indicator = Indicator(opts.envField, indicator_unit(opts), opts.exposureThreshold)
        people = {row["person"]: Exposure() for row in presence.quality["people"]}
        valid = [v for v in readings.values if isinstance(v, float)]
        low, high = min(valid, default=0), max(valid, default=0)
        measured = zip(samples, readings.values, strict=True)
    else:
        measured = ((part, None) for part in parts)

    cells = defaultdict(Cell)
    for _, time, xy in presence.fixes:
        if mask is None or intersects_xy(mask, *xy):
            cells[grid.index(time), *grid.cell(xy)].count += 1

    paths = []
    in_area = defaultdict(float)
    for part, reading in measured:
        if indicator:
            people[part.person].add(reading, part.end - part.start, indicator)
        in_area[part.person] += part.end - part.start
        # Split at time boundaries first so the 3D path follows the actual
        # slice planes even when the slices have unequal durations.
        left = bisect_right(grid.edges, part.start)
        right = bisect_left(grid.edges, part.end)
        times = [part.start, *grid.edges[left:right], part.end]
        for start, end in pairwise(times):
            index = grid.index((start + end) / 2)
            piece = part.clip(start, end)
            base = grid.edges[index]
            scale = grid.height / (grid.edges[index + 1] - base)
            z = index * grid.height
            paths.append(
                {
                    "geometry": LineString(
                        [
                            (*piece.a, z + (start - base) * scale),
                            (*piece.b, z + (end - base) * scale),
                        ]
                    ),
                    "time_value": _iso(start),
                    "end_time": _iso(end),
                    "user_id": part.person,
                    "duration_seconds": end - start,
                }
            )
            if indicator:
                value = reading if isinstance(reading, float) else None
                paths[-1].update(
                    env_exposure=value,
                    env_unit=indicator.unit,
                    color_rgba=exposure_color_rgba(value, low, high),
                )
            for lo, hi in pairwise(grid.cuts(piece)):
                mid = (lo + hi) / 2
                xy = (
                    piece.a[0] + mid * (piece.b[0] - piece.a[0]),
                    piece.a[1] + mid * (piece.b[1] - piece.a[1]),
                )
                cell = cells[index, *grid.cell(xy)]
                cell.people.add(part.person)
                seconds = (hi - lo) * (end - start)
                cell.seconds += seconds
                if indicator:
                    cell.exposure.add(reading, seconds, indicator)
            if len(cells) > 250_000 or len(paths) > 500_000:
                raise ValueError(
                    "Too many cells or segments. Use a coarser grid or shorter window."
                )

    ground = defaultdict(Cell)
    cubes = []
    for (index, col, row), cell in sorted(cells.items()):
        z = index * grid.height
        cubes.append(
            {
                "geometry": grid.polygon(col, row, z),
                **cell.properties(opts.cubeMeasure, indicator),
                "z": z,
                "z_axis": z,
                "time_slice_index": index,
                "time_slice_count": len(grid.ranges),
                "time_range": grid.ranges[index],
                "time_value": _iso(grid.centers_ms[index] / 1000),
                PROCESSED_HEIGHT_FIELD: grid.height,
            }
        )
        if opts.groundProjection:
            footprint = ground[col, row]
            footprint.count += cell.count
            footprint.people.update(cell.people)
            footprint.seconds += cell.seconds
            if indicator:
                footprint.exposure.merge(cell.exposure)

    report = presence.quality
    for row in report["people"]:
        row["inAreaSeconds"] = in_area[row["person"]]
    report["total"]["inAreaSeconds"] = sum(in_area.values())
    report["grid"] = {
        "origin": [float(grid.x0), float(grid.y0)],
        "stepDegrees": [float(grid.dx), float(grid.dy)],
        "sliceEdges": grid.edges.tolist(),
    }
    if not cubes:
        raise ValueError("No fixes or reconstructed time inside the study area.")
    stack = gpd.GeoDataFrame(cubes, crs=4326)
    stack.attrs.update(trajectoryQuality=report, warnings=presence.warnings)
    if indicator:
        exposure = exposure_report(people, indicator, opts, len(samples), report)
        stack.attrs["dynamicExposure"] = exposure
        if not exposure["total"]["matchedSeconds"]:
            presence.warnings.append(
                "No environmental matches. Check UTC hours, indicator and matching radius."
            )
        elif exposure["total"]["coverage"] < 1:
            presence.warnings.append(
                "Unmatched time is excluded from exposure metrics. See the coverage breakdown."
            )
    outputs = [stack]
    if paths:
        outputs.append(gpd.GeoDataFrame(paths, crs=4326))
    if ground:
        outputs.append(
            gpd.GeoDataFrame(
                [
                    {
                        "geometry": grid.polygon(col, row, 0),
                        **cell.properties(opts.cubeMeasure, indicator),
                        "z": 0,
                        "z_axis": 0,
                        "ground_projection": True,
                        PROCESSED_HEIGHT_FIELD: 0,
                    }
                    for (col, row), cell in ground.items()
                ],
                crs=4326,
            )
        )
    return outputs
