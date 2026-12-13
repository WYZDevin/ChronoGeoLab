"""The Overpass query is mode-aware: vehicle modes fetch only through-roads."""
from app.tools.space_time_prism import road_network as rn


class _FakeResp:
    def raise_for_status(self):
        pass

    def json(self):
        return {"elements": []}


def _capture_query(monkeypatch) -> dict:
    captured: dict = {}

    def fake_post(url, data=None, headers=None, timeout=None):
        captured["query"] = data["data"]
        return _FakeResp()

    monkeypatch.setattr(rn.requests, "post", fake_post)
    return captured


def test_driving_download_excludes_minor_roads(monkeypatch):
    captured = _capture_query(monkeypatch)
    rn._fetch_osm_roads((0.0, 0.0, 0.01, 0.01), buffer_deg=0.0, mode="driving")
    q = captured["query"]
    assert "motorway" in q and "primary" in q
    assert "residential" not in q  # minor classes not auto-downloaded for driving
    assert "footway" not in q


def test_walking_download_fetches_all_highways(monkeypatch):
    captured = _capture_query(monkeypatch)
    rn._fetch_osm_roads((0.0, 0.0, 0.01, 0.01), buffer_deg=0.0, mode="walking")
    # No mode-specific class list → unrestricted highway query (footways etc.).
    assert '["highway"]' in captured["query"]


def test_default_mode_fetches_all_highways(monkeypatch):
    captured = _capture_query(monkeypatch)
    rn._fetch_osm_roads((0.0, 0.0, 0.01, 0.01), buffer_deg=0.0)
    assert '["highway"]' in captured["query"]


def test_overpass_successful_empty_reply_proves_coverage(monkeypatch):
    _capture_query(monkeypatch)
    roads = rn._fetch_osm_roads((0, 0, 1, 1), mode="walking")
    assert roads is not None and roads.empty
    assert roads.crs.to_epsg() == 4326


def test_overpass_partial_http_success_is_rejected(monkeypatch):
    import pytest

    class Partial(_FakeResp):
        def json(self):
            return {"elements": [], "remark": "runtime error: Query timed out"}

    monkeypatch.setattr(rn.requests, "post", lambda *a, **kw: Partial())
    with pytest.raises(RuntimeError, match="timed out"):
        rn._fetch_osm_roads((0, 0, 1, 1), mode="walking")


def test_missing_way_nodes_are_not_silently_removed(monkeypatch):
    import pytest

    class Incomplete(_FakeResp):
        def json(self):
            return {"elements": [
                {"type": "node", "id": 1, "lon": 0, "lat": 0},
                {"type": "node", "id": 3, "lon": 1, "lat": 0},
                {"type": "way", "id": 4, "nodes": [1, 2, 3], "tags": {"highway": "primary"}},
            ]}

    monkeypatch.setattr(rn.requests, "post", lambda *a, **kw: Incomplete())
    with pytest.raises(RuntimeError, match="missing way nodes"):
        rn._fetch_osm_roads((0, 0, 1, 1), mode="walking")


def test_expansion_batches_only_missing_rectangles_in_overpass_union(monkeypatch):
    from app.tools.space_time_prism.ppa_engine import fetch_or_cache_osm_roads

    queries = []

    def post(url, data, **kwargs):
        queries.append(data["data"])
        return _FakeResp()

    monkeypatch.setattr(rn.requests, "post", post)
    fetch_or_cache_osm_roads((0.5, 0.25, 1.5, 0.75), "walking")
    out = fetch_or_cache_osm_roads((0, 0, 2, 1), "walking")
    assert out is not None and out.empty
    assert len(queries) == 2
    assert queries[1].count('way["highway"]') == 4
    assert "(0.0,0.0,1.0,0.5)" in queries[1]
    assert "(0.0,1.5,1.0,2.0)" in queries[1]
    assert "(0.0,0.5,0.25,1.5)" in queries[1]
    assert "(0.75,0.5,1.0,1.5)" in queries[1]
    assert "(0.0,0.0,1.0,2.0)" not in queries[1]
