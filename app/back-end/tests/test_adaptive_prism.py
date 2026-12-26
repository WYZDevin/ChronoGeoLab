"""Offline OSM fixtures with complete ways returned for any matching vertex."""

import json

import geopandas as gpd
import pytest
from shapely.geometry import LineString, Point, box

from app.tools.space_time_prism import adaptive, compute_stp, road_network
from app.tools.space_time_prism.ppa_engine.extent import clear_osm_cache, extent_area_km2

URL = "/api/v1/tools/space-time-prism/execute"
A = (-79.388275, 43.64563)
B = (-79.425533, 43.888435)
WEST_A = (-79.60, A[1])
WEST_B = (-79.60, B[1])
# The connector is invisible to the initial query. There is no route in the seed.
DETOUR = [(A, WEST_A), (WEST_A, WEST_B), (WEST_B, B)]
START = {"lng": A[0], "lat": A[1], "timestamp": 1797199345000}
END = {"lng": B[0], "lat": B[1], "timestamp": 1797206545000}
OPTIONS = {
    "_anchorA": START, "_anchorB": END, "minActivityMinutes": 5,
    "speedMode": "driving", "roadSearch": "adaptive",
}


def _roads(ways):
    return gpd.GeoDataFrame(
        [{"osm_id": i, "geometry": LineString(line), "highway": "primary", "oneway": "yes"}
         for i, line in enumerate(ways)], crs=4326,
    )


def _install(monkeypatch, ways=DETOUR, fail_after=None):
    calls = []
    roads = _roads(ways)

    def fetch(bbox, *, mode, buffer_deg, additional_bboxes=(), budget=None):
        assert mode == "directed-driving" and buffer_deg == 0
        if fail_after is not None and len(calls) >= fail_after:
            raise RuntimeError("unavailable")
        queries = [bbox, *additional_bboxes]
        calls.extend(queries)
        keep = [any(w <= x <= e and s <= y <= n for w, s, e, n in queries for x, y in line)
                for line in ways]
        return roads[keep].copy()

    monkeypatch.setattr(road_network, "_fetch_osm_roads", fetch)
    return calls


def _run(**kw):
    return compute_stp(
        START, END, use_osm=True, road_search="adaptive", speed_mode="driving",
        min_activity_minutes=5, **kw,
    )


def test_toronto_detour_across_tile_seams_matches_complete_directed_network(monkeypatch):
    queries = _install(monkeypatch)
    actual = _run()
    expected = compute_stp(START, END, roads=_roads(DETOUR), speed_mode="driving",
                           min_activity_minutes=5)
    seed = queries[0]
    assert extent_area_km2(seed) == pytest.approx(1079.25, abs=0.01)
    assert len(queries) > 1 and all(rect[2] <= seed[0] for rect in queries[1:])
    for i, rect in enumerate(queries):
        assert all(box(*rect).intersection(box(*old)).area == 0 for old in queries[:i])
    assert actual.summary["coverage_status"] == "complete"
    assert actual.summary["coverage_rounds"] == 2
    assert actual.summary["coverage_area_km2"] == pytest.approx(
        sum(extent_area_km2(rect) for rect in queries)
    )
    for key in ("network_length_m", "shortest_path_sec", "total_budget_sec", "speed_factor"):
        assert actual.summary[key] == pytest.approx(expected.summary[key])
    assert actual.network.equals(expected.network)
    assert len(actual.network) == 3
    assert any("road content SHA-256" in note for note in actual.warnings)
    count = len(queries)
    clear_osm_cache()
    assert _run().network.equals(expected.network)
    assert len(queries) == count


def test_existing_route_does_not_hide_a_feasible_outside_alternative(monkeypatch):
    ways = [(A, B), *DETOUR]
    queries = _install(monkeypatch, ways)
    result = _run()
    assert len(result.network) == 4
    assert len(queries) > 1
    # Travel against all three one-way streets, preserving the time order.
    with pytest.raises(ValueError, match="No directed route"):
        compute_stp(
            {**END, "timestamp": START["timestamp"]}, {**START, "timestamp": END["timestamp"]},
            use_osm=True, road_search="adaptive", speed_mode="driving",
        )


def test_unreachable_frontier_and_dead_ends_need_no_download(monkeypatch):
    # A disconnected road leaves the seed. Another reaches an external node
    # from A, but lacks time to get back to B even on a straight motorway.
    far = (-80.32, A[1])
    calls = _install(monkeypatch, [(A, B), ((-79.5, 43.7), WEST_A), (A, far)])
    result = _run()
    assert len(calls) == 1 and result.summary["coverage_rounds"] == 1
    assert result.summary["total_budget_sec"] == 7200
    assert result.summary["min_activity_sec"] == 300
    assert result.summary["speed_factor"] == 1


def test_manual_speed_factor_is_preserved(monkeypatch):
    calls = _install(monkeypatch, [(A, B)])
    result = _run(speed_adjustment="manual", speed_factor=0.7)
    assert result.summary["speed_factor"] == 0.7
    assert len(calls) == 1


def test_gps_calibration_includes_samples_outside_seed(monkeypatch):
    fixes = [(-79.67 + i * 0.006, 43.74) for i in range(9)]
    gps = gpd.GeoDataFrame(
        {"time": [START["timestamp"] + i * 30_000 for i in range(9)]},
        geometry=[Point(*p) for p in fixes], crs=4326,
    )
    ways = [(A, B), fixes]
    calls = _install(monkeypatch, ways)
    opts = {"gps": gps, "time_field": "time", "speed_adjustment": "auto"}
    actual = _run(**opts)
    expected = compute_stp(START, END, speed_mode="driving", roads=_roads(ways),
                           min_activity_minutes=5, **opts)
    assert len(calls) > 1 and actual.summary["coverage_rounds"] == 1
    assert any("8 movement samples" in w for w in actual.warnings)
    assert actual.summary["speed_factor"] == expected.summary["speed_factor"]
    assert actual.network.equals(expected.network)


def test_three_round_detour_reaches_a_second_ring_of_tiles(monkeypatch):
    far_a, far_b = (-79.82, A[1]), (-79.82, B[1])
    ways = [(A, WEST_A), (WEST_A, far_a), (far_a, far_b), (far_b, WEST_B), (WEST_B, B)]
    _install(monkeypatch, ways)
    result = _run()
    assert result.summary["coverage_rounds"] == 3
    assert len(result.network) == len(ways)
    assert result.network.equals(compute_stp(
        START, END, roads=_roads(ways), speed_mode="driving", min_activity_minutes=5,
    ).network)


def test_known_ways_only_terminate_without_rebuilding(monkeypatch):
    from app.tools.space_time_prism import directed_prism

    _install(monkeypatch, [(A, B), (A, WEST_A)])
    calls = []
    build = directed_prism.build_road_graph

    def tracked(*args, **kwargs):
        calls.append(1)
        return build(*args, **kwargs)

    monkeypatch.setattr(directed_prism, "build_road_graph", tracked)
    result = _run()
    assert result.summary["coverage_rounds"] == 2 and len(calls) == 1
    assert len(result.network) == 1


def test_stream_delivers_real_boundaries_and_standard_final_response(client, monkeypatch):
    calls = _install(monkeypatch)
    r = client.post(URL, json={"options": OPTIONS}, headers={"Accept": "application/x-ndjson"})
    assert r.status_code == 200 and r.mimetype == "application/x-ndjson"
    *events, data = [json.loads(line) for line in r.data.splitlines() if line]
    updates = [event["progress"] for event in events]
    assert updates[0]["phase"] == "loading" and not updates[0]["boxes"]
    assert updates[0]["nextBox"] == list(calls[0])
    assert updates[-1]["round"] == 2 and updates[-1]["phase"] == "solving"
    assert data["success"] and data["runMeta"]["params"] == OPTIONS
    assert len(data["runMeta"]["summary"]["bbox"]) == 4
    assert "OSM network" in data["runMeta"]["warnings"][0]
    props = data["outputs"][-1]["features"][0]["properties"]
    assert props["coverage_boxes"] == updates[-1]["boxes"]
    assert props["coverage_area_km2"] == updates[-1]["areaKm2"]
    assert props["coverage_status"] == "complete"
    assert "_roadProgress" not in str(data)
    assert client.post(URL, json={"options": OPTIONS}).json["success"]


@pytest.mark.parametrize("reason", ["osmfailure", "area", "batch", "edges", "timeout"])
def test_limits_and_missing_data_never_produce_partial_success(client, monkeypatch, reason):
    options = {**OPTIONS}
    calls = _install(monkeypatch, [(A, B), *DETOUR], 1 if reason == "osmfailure" else None)
    if reason == "area":
        options["maxAnalysisAreaKm2"] = 1100
    if reason == "batch":
        monkeypatch.setattr(adaptive, "MAX_BATCHES", 1)
    if reason == "edges":
        monkeypatch.setattr(adaptive, "MAX_EDGES", 2)
    if reason == "timeout":
        monkeypatch.setattr(adaptive.DownloadBudget, "__init__",
                            lambda b: setattr(b, "deadline", 0))
    r = client.post(URL, json={"options": options})
    assert r.status_code == 400 and not r.json["success"]
    assert not r.json["outputs"] and "coverage is incomplete" in r.json["error"]
    assert len(calls) <= 1
    stream = client.post(URL, json={"options": options}, headers={"Accept": "application/x-ndjson"})
    final = json.loads(stream.data.splitlines()[-1])
    assert not final["success"] and "coverage is incomplete" in final["error"]


def test_download_size_guard_counts_decoded_chunks():
    class Reply:
        def iter_content(self, _):
            yield b'{"elements":'
            yield b'[]}'

    budget = road_network.DownloadBudget()
    budget.remaining = 13
    with pytest.raises(road_network.CoverageLimit, match="download size"):
        budget.read(Reply())


def test_custom_boundaries_or_uploaded_roads_take_precedence(client, monkeypatch):
    queries = _install(monkeypatch, [(A, B)])
    area = (-79.49, 43.60, -79.30, 43.95)
    response = client.post(URL, json={"options": OPTIONS, "researchArea": {
        "type": "Feature", "properties": {}, "geometry": box(*area).__geo_interface__,
    }})
    assert response.json["success"] and queries == [area]
    assert "coverage_status" not in response.json["outputs"][-1]["features"][0]["properties"]
    r = client.post(URL, json={"options": {
        **OPTIONS, "roadNetworkData": _roads(DETOUR).__geo_interface__,
    }})
    assert r.json["success"] and len(queries) == 1


def test_infeasible_anchor_pair_rejected_before_adaptive_download(client, monkeypatch):
    queries = _install(monkeypatch)
    response = client.post(URL, json={"options": {
        **OPTIONS, "_anchorB": {**END, "lng": -100},
    }})
    assert not response.json["success"] and not queries
    assert "even at maximum speed" in response.json["error"]
