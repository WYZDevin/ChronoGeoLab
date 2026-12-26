"""Normalize the two selected anchors before computing their network prism."""

from typing import Any

import geopandas as gpd

from .models import model_outputs
from .utils import _anchor_label, _parse_epoch_ms


def _point(anchor: dict, label: str) -> dict:
    if "lng" not in anchor or "lat" not in anchor:
        raise ValueError("Both anchors need longitude and latitude.")
    raw = anchor.get("timestamp")
    # Numeric anchor times are Unix milliseconds, including dates before 2001.
    timestamp = int(raw) if isinstance(raw, (int, float)) else _parse_epoch_ms(raw)
    if timestamp is None:
        raise ValueError("Both anchors need timestamps.")
    return {
        "lng": float(anchor["lng"]),
        "lat": float(anchor["lat"]),
        "alt": float(anchor.get("alt") or 0),
        "timestamp": timestamp,
        "label": _anchor_label(anchor, label),
    }


def execute_anchor_prism(
    anchor_a: dict,
    anchor_b: dict,
    options: dict[str, Any],
    gdf: gpd.GeoDataFrame | None = None,
    time_field: str | None = None,
) -> list[gpd.GeoDataFrame]:
    a, b = _point(anchor_a, "Anchor A"), _point(anchor_b, "Anchor B")
    if b["timestamp"] < a["timestamp"]:
        a, b = b, a
    return model_outputs(a, b, options, gdf, time_field)
