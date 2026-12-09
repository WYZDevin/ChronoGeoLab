"""Analytical regression cases for the timed two-anchor prism models."""

import math

import pytest
from pyproj import Geod, Transformer

from app.tools.space_time_prism.directed_prism import window_parts
from app.tools.space_time_prism.interactive import execute_anchor_prism

_TO_WGS = Transformer.from_crs(32617, 4326, always_xy=True)
_GEOD = Geod(ellps="WGS84")


def _ll(x, y=0):
    return _TO_WGS.transform(580000 + x, 4800000 + y)


def _anchor(x, t, y=0):
    lon, lat = _ll(x, y)
    return {"lng": lon, "lat": lat, "alt": 100 + t / 2, "timestamp": t * 1000}


def _way(*xy, **tags):
    return {
        "type": "Feature",
        "geometry": {"type": "LineString", "coordinates": [_ll(*v) for v in xy]},
        "properties": {"highway": "residential", **tags},
    }


def _options(*roads, **kw):
    return {
        "prismMode": "network-based" if roads else "classic",
        "speedMode": "custom",
        "customSpeed": 3.6,
        "roadNetworkData": {"type": "FeatureCollection", "features": list(roads)},
        "timeSlices": 7,
        **kw,
    }


def test_classic_projection_and_cuts():
    a, b = _anchor(0, 0), _anchor(400, 600)
    ppa, cuts, cones, anchors = execute_anchor_prism(b, a, _options())
    d = _GEOD.inv(a["lng"], a["lat"], b["lng"], b["lat"])[2]
    assert ppa.area_m2[0] == pytest.approx(math.pi * 300 * math.sqrt(300**2 - (d / 2) ** 2))
    assert anchors.z.tolist() == [100, 400]
    assert cuts.geometry.iloc[0].x == a["lng"]
    assert cuts.geometry.iloc[-1].x == b["lng"]
    assert cones.direction.tolist() == ["forward", "backward"]
    for i, cut in enumerate(cuts.geometry[1:-1], 1):
        assert cut.is_valid
        for x, y in cut.exterior.coords:
            assert _GEOD.inv(a["lng"], a["lat"], x, y)[2] <= 100 * i + 1e-4
            assert _GEOD.inv(x, y, b["lng"], b["lat"])[2] <= 600 - 100 * i + 1e-4
    assert ppa.geometry[0].equals(execute_anchor_prism(a, b, _options(timeSlices=2))[0].geometry[0])
    small = execute_anchor_prism(a, b, _options(minActivityMinutes=2))[0]
    assert small.area_m2[0] < ppa.area_m2[0]
    for early, late in small.windows_sec[0]:
        assert late - early == pytest.approx(120)


def test_zero_slack_and_coincident():
    a, b = _anchor(0, 0), _anchor(400, 600)
    d = _GEOD.inv(a["lng"], a["lat"], b["lng"], b["lat"])[2]
    ppa, cuts, _, _ = execute_anchor_prism(a, b, _options(customSpeed=d * 3.6 / 600))
    assert ppa.geometry[0].geom_type == "LineString"
    assert set(cuts.geom_type) == {"Point"}
    ppa, cuts, _, _ = execute_anchor_prism(a, _anchor(0, 600), _options(minActivityMinutes=10))
    assert ppa.geometry[0].geom_type == "Point"
    assert set(cuts.geom_type) == {"Point"}


@pytest.mark.parametrize("minutes,length", [(0, 100), (2, 40), (3, 10)])
def test_clipped_branch(minutes, length):
    road, anchors = execute_anchor_prism(
        _anchor(-200, 0),
        _anchor(200, 600),
        _options(
            _way((-200, 0), (0, 0), (200, 0)), _way((0, 0), (0, 500)), minActivityMinutes=minutes
        ),
    )
    assert anchors.network_length_m[0] == pytest.approx(400 + length)
    assert anchors.shortest_path_sec[0] == pytest.approx(400)
    branch = next(w for w in road.windows_sec[0] if w[4] == 2)
    assert branch[:4] == pytest.approx([200, 400, 200 + length, 400 - length])


def test_same_edge_direct_trip_and_access():
    way = _way((0, 0), (1000, 0))
    _, anchors = execute_anchor_prism(_anchor(450, 0), _anchor(550, 150), _options(way))
    assert anchors.shortest_path_sec[0] == pytest.approx(100)
    assert anchors.network_length_m[0] == pytest.approx(150)
    _, anchors = execute_anchor_prism(_anchor(450, 0, 10), _anchor(550, 150, 10), _options(way))
    assert anchors.shortest_path_sec[0] == pytest.approx(120)
    assert anchors.access_sec[0] == pytest.approx(20)
    with pytest.raises(ValueError, match="directed route"):
        execute_anchor_prism(_anchor(450, 0, 10), _anchor(550, 115, 10), _options(way))


def test_oneway_asymmetric_speeds_and_reversed_time():
    a, b = _anchor(0, 0), _anchor(400, 300)
    road = _way((0, 0), (400, 0), oneway="yes")
    assert execute_anchor_prism(b, a, _options(road, speedMode="driving"))[-1].shortest_path_sec[
        0
    ] == pytest.approx(48)
    with pytest.raises(ValueError, match="directed route"):
        execute_anchor_prism(_anchor(400, 0), _anchor(0, 300), _options(road, speedMode="driving"))
    opts = _options(
        _way((0, 0), (400, 0), **{"maxspeed:forward": 60, "maxspeed:backward": 20}),
        speedMode="driving",
    )
    assert execute_anchor_prism(a, b, opts)[-1].shortest_path_sec[0] == pytest.approx(24)
    reverse = execute_anchor_prism(_anchor(400, 0), _anchor(0, 300), opts)
    assert reverse[-1].shortest_path_sec[0] == pytest.approx(72)


@pytest.mark.parametrize(
    "mode,speed", [("walking", 5), ("cycling", 15), ("transit", 30), ("custom", 3.6)]
)
def test_vehicle_limits_do_not_override_profiles(mode, speed):
    _, anchors = execute_anchor_prism(
        _anchor(0, 0),
        _anchor(400, 600),
        _options(_way((0, 0), (400, 0), maxspeed=90), speedMode=mode),
    )
    assert anchors.shortest_path_sec[0] == pytest.approx(400 * 3.6 / speed)


def test_split_at_both_ends():
    pieces = list(window_parts(0, 0, 0, 0, 100, 100, 60, 0))
    assert pieces[0] == pytest.approx((0, 0.3, 0, 60, 30, 30))
    assert pieces[1] == pytest.approx((0.7, 1, 30, 30, 0, 60))


@pytest.mark.parametrize("mode", ["classic", "network-based", "network-hull"])
def test_model_http_contract(client, mode):
    opts = _options(
        _way((0, 0), (400, 0)),
        prismMode=mode,
        speedMode="transit",
        _anchorA=_anchor(0, 0),
        _anchorB=_anchor(400, 600),
    )

    def call():
        return client.post("/api/v1/tools/space-time-prism/execute", json={"options": opts})

    r = call()
    assert r.status_code == 200, r.json
    assert r.json["outputs"][-1]["features"][0]["properties"]["prism_model"] == mode
    assert len(r.json["runMeta"]["summary"]["bbox"]) == 4
    assert bool(r.json["runMeta"]["warnings"]) == (mode != "classic")
    opts["minActivityMinutes"] = 12
    assert call().status_code == 400
    opts["minActivityMinutes"] = 0
    opts["_anchorB"] = _anchor(0, 7500)
    assert call().status_code == 400


def test_untagged_network_and_access_length():
    road = _way((0, 0), (400, 0))
    road["properties"] = {}
    _, anchors = execute_anchor_prism(_anchor(0, 0, 10), _anchor(400, 500, 10), _options(road))
    assert anchors.network_length_m[0] == pytest.approx(400)
    assert anchors.access_sec[0] == pytest.approx(20)


def test_models_require_a_pair(client):
    for mode in ("classic", "network-based", "network-hull"):
        response = client.post(
            "/api/v1/tools/space-time-prism/execute", json={"options": {"prismMode": mode}}
        )
        assert response.status_code == 400
        assert "two explicit timed anchors" in response.json["error"]


def test_directed_osm_tags_are_preserved_and_isolated(monkeypatch):
    from app.tools.space_time_prism import road_network

    class Reply:
        def raise_for_status(self):
            pass

        def json(self):
            return {
                "elements": [
                    {"type": "node", "id": 1, "lon": -80, "lat": 43},
                    {"type": "node", "id": 2, "lon": -80.001, "lat": 43},
                    {
                        "type": "way",
                        "id": 3,
                        "nodes": [1, 2],
                        "tags": {
                            "highway": "residential",
                            "oneway": "-1",
                            "maxspeed:backward": "40",
                        },
                    },
                ]
            }

    def post(url, data, **kwargs):
        queries.append(data["data"])
        return Reply()

    queries = []
    monkeypatch.setattr(road_network.requests, "post", post)
    box = (-81, 42, -79, 44)
    roads = road_network._fetch_osm_roads(box, mode="directed-driving")
    assert "residential" in queries[-1]
    assert roads.iloc[0]["oneway"] == "-1"
    assert roads.iloc[0]["maxspeed:backward"] == "40"
    original = road_network._fetch_osm_roads(box, mode="driving")
    assert "oneway" not in original
    assert "residential" not in queries[-1]


def test_network_hull_uses_snaps_without_access_or_offroad_fragments():
    way = _way((0, 0), (1000, 0))
    a, b = _anchor(450, 0, 10), _anchor(550, 115, 20)
    _, baseline = execute_anchor_prism(a, _anchor(550, 150, 20), _options(way))
    assert baseline.shortest_path_sec[0] == pytest.approx(130)
    with pytest.raises(ValueError, match="including access"):
        execute_anchor_prism(a, b, _options(way))
    roads, summary = execute_anchor_prism(a, b, _options(way, prismMode="network-hull"))
    assert summary.shortest_path_sec[0] == pytest.approx(100)
    assert summary.max_activity_sec[0] == pytest.approx(15)
    assert summary.access_sec[0] == 0
    assert summary.snap_a_m[0] == pytest.approx(10)
    assert summary.snap_b_m[0] == pytest.approx(20)
    assert summary.input_lng.tolist() == [a["lng"], b["lng"]]
    assert summary.input_lat.tolist() == [a["lat"], b["lat"]]
    assert summary.to_crs(32617).geometry.y.tolist() == pytest.approx([4800000] * 2, abs=1e-5)
    assert all(w[4] >= 0 for batch in roads.windows_sec for w in batch)
    assert summary.network_length_m[0] == pytest.approx(115)
    assert roads.to_crs(32617).total_bounds[[1, 3]] == pytest.approx([4800000] * 2, abs=1e-5)


def test_network_hull_retains_directed_clipping_and_dwell():
    way = _way((-200, 0), (0, 0), (200, 0), oneway="yes")
    branch = _way((0, 0), (0, 500))
    opts = _options(way, branch, prismMode="network-hull", minActivityMinutes=2)
    roads, summary = execute_anchor_prism(_anchor(-200, 0), _anchor(200, 600), opts)
    assert summary.network_length_m[0] == pytest.approx(440)
    assert summary.shortest_path_sec[0] == pytest.approx(400)
    assert next(w for w in roads.windows_sec[0] if w[4] == 2)[:4] == pytest.approx(
        [200, 400, 240, 360]
    )
    with pytest.raises(ValueError, match="No directed route") as exc:
        execute_anchor_prism(_anchor(200, 0), _anchor(-200, 600), opts)
    assert "including access" not in str(exc.value)


def test_network_hull_stationary_result_is_at_snapped_location():
    opts = _options(_way((0, 0), (400, 0)), prismMode="network-hull", minActivityMinutes=10)
    roads, anchors = execute_anchor_prism(_anchor(0, 0, 10), _anchor(0, 600, 10), opts)
    assert roads.geometry[0].geom_type == "Point"
    assert roads.geometry[0].equals(anchors.geometry[0])
    assert anchors.shortest_path_sec[0] == anchors.access_sec[0] == 0
    assert roads.windows_sec[0] == [[0, 600]]


def test_network_hull_download_covers_detours_after_free_snaps(monkeypatch):
    from app.tools.space_time_prism import directed_prism

    # Each snap moves its anchor inward by 160 m. A feasible bend 400 m off the
    # A–B axis falls outside the tight raw ellipse plus 300 m of snap padding.
    detour = _way((-490, 0), (0, 400), (490, 0))

    def fetch(box, mode):
        west, south, east, north = box
        for lng, lat in detour["geometry"]["coordinates"]:
            assert west <= lng <= east and south <= lat <= north
        return directed_prism._load_road_network_gdf(_options(detour))

    monkeypatch.setattr(directed_prism, "fetch_or_cache_osm_roads", fetch)
    opts = _options(prismMode="network-hull", roadNetworkData=None)
    _, anchors = execute_anchor_prism(_anchor(-650, 0), _anchor(650, 1300), opts)
    assert anchors.shortest_path_sec[0] == pytest.approx(2 * math.hypot(490, 400))


@pytest.mark.parametrize("mode", ["network-based", "network-hull"])
def test_network_display_tiers_follow_clipped_fragments_and_preserve_local_roads(client, mode):
    opts = _options(
        _way((0, 0), (200, 0), highway="primary_link"),
        _way((200, 0), (400, 0), highway="residential"),
        _way((200, 0), (200, 500), highway="service"),
        prismMode=mode,
        speedMode="driving",
        _anchorA=_anchor(0, 0, 10),
        _anchorB=_anchor(400, 120, 10),
    )
    response = client.post("/api/v1/tools/space-time-prism/execute", json={"options": opts})
    assert response.status_code == 200
    roads, anchors = response.json["outputs"]
    ranks = {}
    for feature in roads["features"]:
        p = feature["properties"]
        assert len(p["road_tiers"]) == len(feature["geometry"]["coordinates"])
        for w, tier in zip(p["windows_sec"], p["road_tiers"], strict=True):
            ranks[w[4]] = tier
    assert ranks == {0: 2, 1: 5, 2: 6, **({-1: 0, -2: 0} if mode == "network-based" else {})}
    assert 400 < anchors["features"][0]["properties"]["network_length_m"] < 900
