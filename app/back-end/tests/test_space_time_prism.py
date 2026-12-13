"""Public API constraints for the two-anchor space-time prism."""

import pytest

from app.tools.space_time_prism import directed_prism


@pytest.mark.parametrize(("key", "value"), [
    ("prismMode", "classic"), ("prismMode", "network-based"),
    ("prismMode", "gps-road-network"), ("analysisMode", "pasta"),
    ("prismAnalysisMode", "pasta"),
])
def test_retired_prism_requests_are_rejected(client, key, value):
    response = client.post("/api/v1/tools/space-time-prism/execute", json={"options": {
        "_anchorA": {"lng": 0.0, "lat": 0.0, "timestamp": 0},
        "_anchorB": {"lng": 0.02, "lat": 0.0, "timestamp": 3_000_000},
        key: value,
    }})
    assert response.status_code == 400
    assert key in response.json["error"]
    assert response.json["outputs"] == []


def test_trajectory_input_requires_explicit_anchors(client, sample_points):
    response = client.post("/api/v1/tools/space-time-prism/execute", json={
        "data": sample_points, "attributes": {"time": "timestamp"},
    })
    assert response.status_code == 400
    assert "two explicit timed anchors" in response.json["error"]


@pytest.mark.parametrize(("mode", "gap_minutes", "expected_error"), [
    ("walking", 121, "120-minute limit"),
    ("driving", 90, "exceeds the 25,000.00 km² limit for driving"),
])
def test_road_prism_explorer_rejects_before_fetching(
    client, monkeypatch, mode, gap_minutes, expected_error
):
    def unexpected_fetch(*args, **kwargs):
        pytest.fail("rejected prism tried fetching roads")

    monkeypatch.setattr(directed_prism, "fetch_or_cache_osm_roads", unexpected_fetch)
    start = 1_704_103_200_000
    resp = client.post(
        "/api/v1/tools/space-time-prism/execute",
        json={"options": {
            "analysisMode": "interactive",
            "prismMode": "network-hull",
            "speedMode": mode,
            "_anchorA": {"lng": 0.0, "lat": 0.0, "timestamp": start},
            "_anchorB": {"lng": 0.02, "lat": 0.0, "timestamp": start + gap_minutes * 60_000},
        }},
    )

    assert resp.status_code == 400
    payload = resp.get_json()
    assert payload["success"] is False
    assert payload["outputs"] == []
    assert expected_error in payload["error"]
