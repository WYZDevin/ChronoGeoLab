"""Planar prisms in a local metric plane, including zero-width limiting cases."""

from __future__ import annotations

import math

import geopandas as gpd
import numpy as np
from pyproj import CRS, Geod, Transformer
from shapely.geometry import LineString, Point, Polygon

from .utils import SPEED_PRESETS

EPS = 1e-6
RING_SIZE = 192


def model_speed(options: dict) -> float:
    mode = options.get("speedMode", "walking")
    if mode == "custom":
        speed = float(options.get("customSpeed", 5))
        if not 1 <= speed <= 120:
            raise ValueError("Custom speed must be between 1 and 120 km/h.")
        return speed
    if mode not in SPEED_PRESETS:
        raise ValueError("Unknown travel mode.")
    return float(SPEED_PRESETS[mode])


def classic_outputs(p1, p2, budget, activity, speed_kmh, count):
    """Return a slice-independent footprint, horizontal cuts and reference cones.

    The x axis passes through both foci. On the ellipse the distances to A and B
    are a ± cx/a. Thus each boundary vertex has an exact time window and a
    straight generator to each cone's apex, independent of the number of cuts.
    """
    geod = Geod(ellps="WGS84")
    lon, lat = p1["lng"], p1["lat"]
    bearing, _, distance = geod.inv(lon, lat, p2["lng"], p2["lat"])
    speed = speed_kmh / 3.6
    shortest = distance / speed
    if shortest + activity > budget + EPS:
        raise ValueError(
            f"Classic prism infeasible. Minimum travel is {shortest / 60:.2f} min "
            f"plus {activity / 60:g} min activity. Budget is {budget / 60:.2f} min."
        )

    mx, my, _ = geod.fwd(lon, lat, bearing, distance / 2)
    crs = CRS.from_proj4(f"+proj=aeqd +lat_0={my} +lon_0={mx} +datum=WGS84 +units=m")
    project = Transformer.from_crs(4326, crs, always_xy=True)
    unproject = Transformer.from_crs(crs, 4326, always_xy=True)
    bx, by = project.transform(p2["lng"], p2["lat"])
    theta = math.atan2(by, bx) if distance > EPS else 0
    co, si = math.cos(theta), math.sin(theta)
    c = distance / 2
    a = c if abs(budget - activity - shortest) <= EPS else (budget - activity) * speed / 2
    b = math.sqrt(max(0, (a - c) * (a + c)))
    angles = np.arange(RING_SIZE) * (2 * math.pi / RING_SIZE)
    cosine, sine = np.cos(angles), np.sin(angles)

    def geometry(xs, ys):
        lngs, lats = unproject.transform(co * xs - si * ys, si * xs + co * ys)
        points = list(zip(lngs, lats, strict=True))
        return LineString(points) if len(points) == 2 else Polygon(points)

    def focus(p):
        return Point(p["lng"], p["lat"])

    def section(t):
        if t == 0:
            return focus(p1)
        if t == budget:
            return focus(p2)
        r, s = speed * t, speed * (budget - t)
        # Each disc and the activity ellipse are symmetric about the x axis.
        left, right = max(-a, -c - r, c - s), min(a, -c + r, c + s)
        if right - left < EPS:
            x = (left + right) / 2
            return Point(*unproject.transform(co * x, si * x))
        if b == 0:
            return geometry(np.array([left, right]), np.zeros(2))
        # Include all possible changes of the limiting boundary, even on thin lenses.
        cuts = []
        if c > EPS:
            cuts = [(r * r - s * s) / (4 * c), a * (r - a) / c, a * (a - s) / c]
        u = np.linspace(0, math.pi, RING_SIZE // 2 + 1)
        xs = left + (right - left) * (1 - np.cos(u)) / 2
        xs = np.unique(np.r_[xs, [q for q in cuts if left < q < right]])
        ys = np.sqrt(
            np.maximum(
                0,
                np.minimum.reduce(
                    [
                        r * r - (xs + c) ** 2,
                        s * s - (xs - c) ** 2,
                        b * b * (1 - (xs / a) ** 2),
                    ]
                ),
            )
        )
        ys[0] = ys[-1] = 0
        return geometry(np.r_[xs, xs[-2:0:-1]], np.r_[-ys, ys[-2:0:-1]])

    if a == 0:
        footprint, windows = focus(p1), [[0.0, budget]]
    elif b == 0:
        footprint = LineString([focus(p1), focus(p2)])
        windows = [[0.0, budget - shortest], [shortest, budget]]
    else:
        footprint = geometry(a * cosine, b * sine)
        windows = [
            [
                max(0.0, float((a + c * u) / speed)),
                min(budget, float((a + c * u) / speed + activity)),
            ]
            for u in cosine
        ]
        windows.append(windows[0])

    ppa = gpd.GeoDataFrame(
        [
            {
                "_dataset_type": "classic-ppa",
                "geometry": footprint,
                "windows_sec": windows,
                "area_m2": math.pi * a * b,
            }
        ],
        crs=4326,
    )
    slices = gpd.GeoDataFrame(
        [
            {
                "_dataset_type": "classic-slices",
                "_slice": i,
                "elapsed_sec": float(t),
                "geometry": section(t),
                "_timestamp": p1["timestamp"] + float(t) * 1000,
            }
            for i, t in enumerate(np.linspace(0, budget, count))
        ],
        crs=4326,
    )
    cones = gpd.GeoDataFrame(
        [
            {
                "_dataset_type": "classic-cones",
                "direction": direction,
                "geometry": geometry(x + budget * speed * cosine, budget * speed * sine),
            }
            for x, direction in [(-c, "forward"), (c, "backward")]
        ],
        crs=4326,
    )
    return [ppa, slices, cones], {"shortest_path_sec": shortest, "speed_kmh": speed_kmh}
