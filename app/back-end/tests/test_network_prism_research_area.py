"""Research-area pre-clipping of the two-anchor network prism OSM download."""

import geopandas as gpd
import pytest
from shapely.geometry import LineString

from app.tools.space_time_prism import directed_prism
from app.tools.space_time_prism.interactive import execute_anchor_prism
from app.tools.space_time_prism.network_prism import (
    _anchor_ellipse_bbox,
    _intersect_bbox,
    _research_area_geom,
)
from app.tools.space_time_prism.ppa_engine import make_mode_profile
from app.tools.space_time_prism.ppa_engine.extent import is_extent_too_large


def _area(west, south, east, north):
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[
                        [west, south], [east, south], [east, north],
                        [west, north], [west, south],
                    ]],
                },
                "properties": {},
            }
        ],
    }


def test_intersect_bbox_overlap_and_disjoint():
    assert _intersect_bbox((0, 0, 2, 2), (1, 1, 3, 3)) == (1, 1, 2, 2)
    assert _intersect_bbox((0, 0, 1, 1), (2, 2, 3, 3)) is None


def test_research_area_geom_handles_missing_and_feature():
    assert _research_area_geom(None) is None
    assert _research_area_geom({"type": "FeatureCollection", "features": []}) is None
    geom = _research_area_geom(_area(0, 0, 1, 1)["features"][0])  # bare Feature
    assert geom is not None and not geom.is_empty


def test_download_skips_when_area_disjoint_from_anchors(monkeypatch):
    def unexpected(*args, **kwargs):
        pytest.fail("unreachable research area triggered a road download")

    monkeypatch.setattr(directed_prism, "fetch_or_cache_osm_roads", unexpected)
    with pytest.raises(ValueError, match="inside the active research area"):
        execute_anchor_prism(
            {"lng": -72, "lat": 41, "timestamp": 0},
            {"lng": -72.01, "lat": 41.01, "timestamp": 600_000},
            {"_researchArea": _area(0, 0, 1, 1)},
        )


def test_download_clips_extent_to_area(monkeypatch):
    """A large reachable extent is clipped to a small research area before fetch,
    so the download stays under the per-mode cap instead of failing."""
    captured: dict = {}

    def fake_fetch(bbox, mode, **kw):
        captured["bbox"] = bbox
        return gpd.GeoDataFrame(
            {"highway": ["residential"]},
            geometry=[LineString([(-72.0, 41.0), (-72.01, 41.01)])],
            crs="EPSG:4326",
        )

    monkeypatch.setattr(directed_prism, "fetch_or_cache_osm_roads", fake_fetch)

    profile = make_mode_profile("driving")
    # The unclipped ellipse exceeds the driving cap. The research area fits.
    anchor_a = {"lng": -72.0, "lat": 41.0}
    anchor_b = {"lng": -72.01, "lat": 41.01}
    budget_seconds = 90 * 60
    extent = _anchor_ellipse_bbox(anchor_a, anchor_b, profile, budget_seconds)
    assert is_extent_too_large(extent, profile.mode)[0]
    area = _area(-72.05, 40.95, -71.95, 41.05)
    roads, _ = execute_anchor_prism(
        {**anchor_a, "timestamp": 0}, {**anchor_b, "timestamp": budget_seconds * 1000},
        {"speedMode": "driving", "_researchArea": area},
    )
    assert not roads.empty
    assert any("Clipped OSM download extent" in w for w in roads.attrs["warnings"])
    west, _s, east, _n = captured["bbox"]
    assert west >= -72.05 - 1e-9 and east <= -71.95 + 1e-9


@pytest.mark.parametrize(("adjustment", "factor", "expected"), [
    ("manual", 0.5, 0.5), ("auto", 1, 0.55),
])
def test_two_hour_driving_uses_known_speed_before_fetch(monkeypatch, adjustment, factor, expected):
    # At longitude zero the midpoint is 08:00, so standalone Auto uses rush-hour speeds.
    a = {"lng": 0, "lat": 0, "timestamp": 7 * 3600_000}
    b = {"lng": 0.01, "lat": 0, "timestamp": 9 * 3600_000}
    boxes = []

    def fetch(box, mode, **kwargs):
        boxes.append(box)
        return gpd.GeoDataFrame(
            {"highway": ["residential"]}, geometry=[LineString([(0, 0), (0.01, 0)])], crs=4326
        )

    monkeypatch.setattr(directed_prism, "fetch_or_cache_osm_roads", fetch)
    _, anchors = execute_anchor_prism(a, b, {
        "speedMode": "driving", "speedAdjustment": adjustment, "speedFactor": factor,
    })
    assert len(boxes) == 1
    too_large, area, _ = is_extent_too_large(boxes[0], "driving")
    assert not too_large and 16_000 < area < 20_000
    assert anchors.total_budget_sec[0] == 7200
    assert anchors.speed_factor[0] == expected
    assert anchors.shortest_path_sec[0] == pytest.approx(1114 / (30 / 3.6 * expected), rel=0.01)


def test_auto_with_enough_gps_samples_keeps_calibration_headroom(monkeypatch):
    from shapely.geometry import Point

    def unexpected(*args, **kwargs):
        pytest.fail("a potentially fast GPS calibration was treated as slow urban driving")

    monkeypatch.setattr(directed_prism, "fetch_or_cache_osm_roads", unexpected)
    data = gpd.GeoDataFrame(
        {"_timestamp": [i * 60_000 for i in range(9)]},
        geometry=[Point(i * 0.001, 0) for i in range(9)], crs=4326,
    )
    with pytest.raises(ValueError, match="25,000.00 km² limit"):
        execute_anchor_prism(
            {"lng": 0, "lat": 0, "timestamp": 7 * 3600_000},
            {"lng": 0.01, "lat": 0, "timestamp": 8 * 3600_000},
            {"speedMode": "driving", "speedAdjustment": "auto"}, data,
        )
