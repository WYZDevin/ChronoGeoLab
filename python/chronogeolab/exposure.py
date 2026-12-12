"""Client-side UTC and nearest-point matching for the two-pass Cube endpoint."""

from __future__ import annotations

import math
from collections import defaultdict
from datetime import datetime

import numpy as np
from scipy.spatial import cKDTree


class Hour:
    """Index candidate points once. Refine distances at each sample latitude."""

    def __init__(self, rows):
        self.xy = np.array([xy[:2] for xy, _ in rows], dtype=float)
        self.values = [v for _, v in rows]
        self.tree = cKDTree(self.xy)

    def match(self, lon, lat, radius):
        cosine = max(1e-15, math.cos(math.radians(lat)))
        # All points in the local metric ellipse lie in this degree-radius disk.
        candidates = self.tree.query_ball_point([lon, lat], radius / 111195 / cosine + 1e-12)
        if not candidates:
            return "too_far"

        def distance(i):
            x, y = self.xy[i]
            return ((x - lon) * cosine) ** 2 + (y - lat) ** 2

        idx = min(candidates, key=lambda i: (distance(i), i))
        return self.values[idx] if distance(idx) <= (radius / 111195) ** 2 else "too_far"


def match_exposure(plan, environment, field):
    dated, daily = defaultdict(list), defaultdict(list)
    seen = False
    for feature in environment["features"]:
        props = feature["properties"]
        stamp = props.get("timestamp")
        if stamp:
            hour = math.floor(datetime.fromisoformat(stamp).timestamp() / 3600)
            rows = dated[hour]
        else:
            try:
                h = float(props.get("hour"))
            except (TypeError, ValueError):
                continue
            if not h.is_integer() or not 0 <= h < 24:
                continue
            rows = daily[int(h)]
        value = props.get(field)
        seen |= field in props
        if isinstance(value, bool):
            continue
        try:
            value = float(value)
        except (TypeError, ValueError):
            continue
        if math.isfinite(value):
            rows.append((feature["geometry"]["coordinates"], value))
    if not seen:
        raise ValueError("Missing environmental indicator.")
    if not dated and not daily:
        raise ValueError("No valid environmental UTC hours.")
    trees = {}
    values = []
    for x, y, t in plan["points"]:
        hour = math.floor(t / 3600)
        rows = dated.get(hour, daily.get(hour % 24))
        if rows is None:
            values.append(None)
        elif not rows:
            values.append("invalid_value")
        else:
            key = id(rows)
            if key not in trees:
                trees[key] = Hour(rows)
            values.append(trees[key].match(x, y, plan["maxMatchMeters"]))
    return {"planId": plan["planId"], "values": values}
