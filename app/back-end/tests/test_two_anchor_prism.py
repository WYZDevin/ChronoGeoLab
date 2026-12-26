"""Tests for the two-anchor network space-time prism.

Covers the per-edge directed arrival and departure windows and an
end-to-end run of ``execute_anchor_prism`` on a synthetic straight road.
"""
from __future__ import annotations

import pytest

from app.tools.space_time_prism import directed_prism
from app.tools.space_time_prism.interactive import execute_anchor_prism
from app.tools.space_time_prism.network_prism import _anchor_ellipse_bbox
from app.tools.space_time_prism.ppa_engine import make_mode_profile
from app.tools.space_time_prism.ppa_engine.extent import (
    compute_padded_extent,
    extent_area_km2,
)


@pytest.mark.parametrize(("remaining_to_b", "budget", "expected"), [
    ((100, 0), 200, [(0, 1)]),  # the full direct corridor
    ((100, 0), 50, []),         # too short to travel from A to B
    ((0, 100), 100, [(0, 0.5)]),  # both anchors at the near end
])
def test_continuous_feasible_intervals(remaining_to_b, budget, expected):
    parts = directed_prism.window_parts(0, 100, *remaining_to_b, 100, 100, budget, 0)
    assert [(start, end) for start, end, *_ in parts] == expected


class TestEllipseExtent:
    def _anchors(self, km_apart: float):
        import math
        lat = 42.3
        dlng = km_apart / (111.320 * math.cos(math.radians(lat)))
        return {"lng": -83.0, "lat": lat}, {"lng": -83.0 + dlng, "lat": lat}

    def test_ellipse_far_smaller_than_box_buffer(self):
        prof = make_mode_profile("driving")
        a, b = self._anchors(30.0)
        k = 3300.0
        import numpy as np
        old = compute_padded_extent(
            np.array([a["lng"], b["lng"]]), np.array([a["lat"], b["lat"]]),
            prof, k, anchor_a=a, anchor_b=b,
        )
        new = _anchor_ellipse_bbox(a, b, prof, k)
        assert extent_area_km2(new) < 0.4 * extent_area_km2(old)

    def test_ellipse_contains_both_anchors(self):
        prof = make_mode_profile("driving")
        a, b = self._anchors(30.0)
        west, south, east, north = _anchor_ellipse_bbox(a, b, prof, 3300.0)
        for pt in (a, b):
            assert west <= pt["lng"] <= east
            assert south <= pt["lat"] <= north

    def test_corridor_stays_tight_as_anchors_separate(self):
        # Pushing the anchors apart spends more of the budget on the trip, so
        # the perpendicular slack shrinks — area must not blow up.
        prof = make_mode_profile("driving")
        near = _anchor_ellipse_bbox(*self._anchors(30.0), prof, 3300.0)
        far = _anchor_ellipse_bbox(*self._anchors(55.0), prof, 3300.0)
        assert extent_area_km2(far) <= extent_area_km2(near) * 1.2

# ────────────────────────────────────────────────────────────────────────
# End-to-end on a synthetic straight road
# ────────────────────────────────────────────────────────────────────────

# ~2.23 km straight road near the equator (1 deg lon ≈ 111.32 km at lat 0).
_ROAD = {
    "type": "FeatureCollection",
    "features": [
        {
            "type": "Feature",
            "geometry": {
                "type": "LineString",
                "coordinates": [[0.0, 0.0], [0.005, 0.0], [0.010, 0.0],
                                [0.015, 0.0], [0.020, 0.0]],
            },
            "properties": {"highway": "residential"},
        }
    ],
}

# Walking 5 km/h ⇒ ~1603 s to cross the whole 2.23 km road.
_ANCHOR_A = {"lng": 0.0, "lat": 0.0, "alt": 0.0, "timestamp": 0, "label": "A"}
_ANCHOR_B = {"lng": 0.020, "lat": 0.0, "alt": 1000.0, "timestamp": 3_000_000, "label": "B"}


def _opts(**overrides):
    base = {
        "speedMode": "walking",
        "minActivityMinutes": 5,
        "timeSlices": 6,
        "roadNetworkData": _ROAD,
        "autoDownloadOSM": False,
    }
    base.update(overrides)
    return base


def test_reachable_intervals_meet_the_activity_minimum():
    roads, anchors = execute_anchor_prism(_ANCHOR_A, _ANCHOR_B, _opts())
    assert set(roads["_dataset_type"]) == {"network-pna"}
    assert anchors["z"].tolist() == [0, 1000]
    for windows in roads["windows_sec"]:
        for ea, la, eb, lb, _ in windows:
            assert min(la - ea, lb - eb) >= 300 - 1e-6


def test_anchor_beyond_snap_distance():
    with pytest.raises(ValueError, match="from a usable road"):
        execute_anchor_prism({**_ANCHOR_A, "lat": 5}, _ANCHOR_B, _opts())


def test_two_hour_limit():
    _, anchors = execute_anchor_prism(_ANCHOR_A, {**_ANCHOR_B, "timestamp": 7_200_000}, _opts())
    assert anchors.total_budget_sec[0] == 7200
    with pytest.raises(ValueError, match="120-minute limit"):
        execute_anchor_prism(_ANCHOR_A, {**_ANCHOR_B, "timestamp": 7_200_001}, _opts())


def test_supplied_road_extent_limit_rejects_before_building_graph(monkeypatch):
    def unexpected_graph(*args, **kwargs):
        pytest.fail("oversized road network reached graph construction")

    monkeypatch.setattr(directed_prism, "build_road_graph", unexpected_graph)
    road = {
        "type": "FeatureCollection",
        "features": [{
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": [[0, 0], [1, 1]]},
            "properties": {"highway": "residential"},
        }],
    }
    with pytest.raises(ValueError, match="road network extent.*1,500"):
        execute_anchor_prism(_ANCHOR_A, _ANCHOR_B, _opts(roadNetworkData=road))


def test_missing_network():
    with pytest.raises(ValueError, match="No roads available"):
        execute_anchor_prism(_ANCHOR_A, _ANCHOR_B, _opts(roadNetworkData=None))
