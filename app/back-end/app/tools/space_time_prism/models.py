"""Explicit two-anchor models with continuous time windows."""

import math

from shapely.geometry import Point

from .classic import EPS, classic_outputs, model_speed
from .directed_prism import directed_outputs
from .network_prism import _anchors_gdf, _research_area_geom
from .utils import _validate_prism_duration

ANCHOR_MODELS = ("classic", "network-based", "network-hull")


def model_outputs(p1, p2, options, gdf, time_field):
    mode = options["prismMode"]
    budget = (p2["timestamp"] - p1["timestamp"]) / 1_000
    _validate_prism_duration(budget)
    if budget <= 0:
        raise ValueError("Choose anchors with different timestamps.")
    activity = float(options.get("minActivityMinutes", 0)) * 60
    if not 0 <= activity <= budget:
        raise ValueError("Minimum activity must be between zero and the time budget.")
    count = int(options.get("timeSlices", 15))
    if not 2 <= count <= 30:
        raise ValueError("Choose between 2 and 30 time slices.")
    area = _research_area_geom(options.get("_researchArea"))
    for anchor in (p1, p2):
        if not (-180 <= anchor["lng"] <= 180 and -90 <= anchor["lat"] <= 90):
            raise ValueError("Invalid anchor coordinates.")
        if area is not None and not area.intersects(Point(anchor["lng"], anchor["lat"])):
            raise ValueError("Both anchors must be inside the active research area.")
    speed = model_speed(options)
    endpoints = None
    if mode == "classic":
        outputs, metrics = classic_outputs(p1, p2, budget, activity, speed, count)
    else:
        outputs, metrics, endpoints = directed_outputs(
            p1, p2, budget, activity, options, gdf, time_field
        )
    z0, z1 = p1["alt"], p2["alt"]
    if not math.isfinite(z0 + z1) or z1 <= z0:
        z0, z1 = 0.0, max(100.0, budget * speed / 7.2)
    anchors = _anchors_gdf(p1, p2, p1["timestamp"], p2["timestamp"], z0, z1)
    if endpoints is not None:
        # With no access legs the entire time interval belongs to the road.
        # Keep the two original picks available for inspection and export.
        anchors["input_lng"] = [p1["lng"], p2["lng"]]
        anchors["input_lat"] = [p1["lat"], p2["lat"]]
        anchors.geometry = [
            Point(lng, lat, z) for (lng, lat), z in zip(endpoints, (z0, z1), strict=True)
        ]
    summary = {
        "prism_model": mode,
        "total_budget_sec": budget,
        "min_activity_sec": activity,
        "time_slices": count,
        "speed_mode": options.get("speedMode", "walking"),
        "max_activity_sec": max(0, budget - metrics["shortest_path_sec"]),
        **metrics,
    }
    if summary["max_activity_sec"] < EPS:
        summary["max_activity_sec"] = 0.0
    anchors.attrs["prism_summary"] = summary
    for key, value in summary.items():
        anchors[key] = value
    return [*outputs, anchors]
