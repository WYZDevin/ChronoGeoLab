"""Public, in-process network prism and its time slices."""

import json

import geopandas as gpd
import pytest
from shapely.geometry import LineString, Point, shape

from app.tools.space_time_prism import compute_pna, compute_stp, directed_prism


@pytest.fixture()
def trip():
    # A 400 m route with a 500 m dead end at the midpoint.
    roads = gpd.GeoDataFrame(
        geometry=[LineString([(-200, 0), (0, 0), (200, 0)]), LineString([(0, 0), (0, 500)])],
        crs=32617,
    )
    roads.geometry = roads.translate(580_000, 4_800_000)
    a, _, b = roads.to_crs(4326).geometry.iloc[0].coords
    start = {"lng": a[0], "lat": a[1], "timestamp": "2025-01-01T10:00Z"}
    end = {"lng": b[0], "lat": b[1], "timestamp": "2025-01-01T10:10Z"}
    return start, end, roads


def test_local_file_matches_api(client, trip, tmp_path):
    start, end, roads = trip
    data = roads.to_crs(4326).to_geo_dict()
    path = tmp_path / "roads.geojson"
    path.write_text(json.dumps(data))
    result = compute_stp(
        start, end, roads=path, speed_mode="transit", speed_adjustment="manual", speed_factor=0.8
    )
    response = client.post(
        "/api/v1/tools/space-time-prism/execute",
        json={
            "options": {
                "prismMode": "network-hull",
                "_anchorA": start,
                "_anchorB": end,
                "roadNetworkData": data,
                "speedMode": "transit",
                "speedAdjustment": "manual",
                "speedFactor": 0.8,
            }
        },
    )
    assert response.status_code == 200
    network, anchors = response.json["outputs"]
    assert result.warnings == response.json["runMeta"]["warnings"]
    assert result.warnings
    pna = compute_pna(
        start, end, roads=path, speed_mode="transit", speed_adjustment="manual", speed_factor=0.8
    )
    assert pna.equals(result.network)
    assert pna.attrs["warnings"] == result.warnings
    assert pna.attrs["summary"]["speed_factor"] == 0.8
    assert result.summary.items() <= anchors["features"][0]["properties"].items()
    assert result.anchors.geometry.tolist() == [shape(f["geometry"]) for f in anchors["features"]]
    assert result.network.crs.to_epsg() == result.anchors.crs.to_epsg() == 4326
    batch = network["features"][0]
    assert result.network.geometry.tolist() == list(shape(batch["geometry"]).geoms)
    for row, window in zip(
        result.network.itertuples(), batch["properties"]["windows_sec"], strict=True
    ):
        ea, la, eb, lb, edge = window
        assert row.edge_id == edge
        assert (row.earliest_start_sec, row.latest_start_sec, row.dwell_start_sec) == (
            ea,
            la,
            la - ea,
        )
        assert (row.earliest_end_sec, row.latest_end_sec, row.dwell_end_sec) == (eb, lb, lb - eb)


def test_pna_clips_the_branch_to_the_available_stay(trip):
    start, end, roads = trip
    options = dict(roads=roads, speed_mode="custom", custom_speed=3.6)
    full = compute_pna(start, end, **options)
    pna = compute_pna(end, start, min_activity_minutes=2, **options)
    # At 1 m/s, 400 s of travel plus a 120 s stay leaves 80 s for a round trip.
    assert full.attrs["summary"]["network_length_m"] == pytest.approx(500)
    assert pna.attrs["summary"]["network_length_m"] == pytest.approx(440)
    assert pna.attrs["summary"]["min_activity_sec"] == 120
    assert "time_slices" not in pna.attrs["summary"]
    assert pna.crs.to_epsg() == 4326
    assert pna.to_crs(32617).total_bounds[3] == pytest.approx(4_800_040, abs=0.01, rel=0)
    assert pna[["dwell_start_sec", "dwell_end_sec"]].min().min() == pytest.approx(120)
    # Two slices contain only the anchors, yet the entire feasible network survives.
    prism = compute_stp(start, end, min_activity_minutes=2, time_slices=2, **options)
    assert pna.equals(prism.network)


def test_slices_use_continuous_windows_and_chronological_anchors(trip):
    start, end, roads = trip
    options = dict(roads=roads, speed_mode="custom", custom_speed=3.6, min_activity_minutes=2)
    result = compute_stp(end, start, time_slices=7, **options)
    assert result.summary["network_length_m"] == pytest.approx(440)
    assert result.summary["max_activity_sec"] == pytest.approx(200)
    assert result.network.equals(compute_stp(start, end, time_slices=2, **options).network)
    slices = result.slices.to_crs(32617)
    assert slices.elapsed_sec.tolist() == [0, 100, 200, 300, 400, 500, 600]
    assert slices["_timestamp"].iloc[3] == result.anchors["_timestamp"].iloc[0] + 300_000
    assert slices.geometry.iloc[0].distance(Point(579_800, 4_800_000)) < 1e-6
    assert slices.geometry.iloc[-1].distance(Point(580_200, 4_800_000)) < 1e-6
    # At 300 s only the central 200 m and the first 40 m of the branch are feasible.
    assert slices.length.tolist() == pytest.approx([0, 100, 200, 240, 200, 100, 0], abs=0.01)


def test_stationary_and_zero_slack_slices(trip):
    start, end, roads = trip
    stop = compute_stp(
        start,
        {**start, "timestamp": end["timestamp"]},
        roads=roads,
        min_activity_minutes=10,
        time_slices=3,
    )
    assert stop.network.geometry.iloc[0].geom_type == "Point"
    assert stop.network.dwell_start_sec.tolist() == [600]
    pna = compute_pna(
        start, {**start, "timestamp": end["timestamp"]}, roads=roads, min_activity_minutes=10
    )
    assert pna.equals(stop.network)
    assert pna.attrs["summary"]["network_length_m"] == 0
    assert all(g.equals(stop.network.geometry.iloc[0]) for g in stop.slices.geometry)
    moving = compute_stp(
        {**start, "timestamp": 0},
        {**end, "timestamp": 400_000},
        roads=roads,
        speed_mode="custom",
        custom_speed=3.6,
        time_slices=5,
    )
    assert moving.slices.geom_type.tolist() == ["MultiPoint"] * 5
    assert [len(g.geoms) for g in moving.slices.geometry] == [1] * 5


@pytest.mark.parametrize("compute", [compute_stp, compute_pna])
def test_road_resolution_requires_explicit_osm(trip, monkeypatch, compute):
    start, end, roads = trip
    calls = []

    def fetch(box, mode, **kwargs):
        calls.append(mode)
        return roads.to_crs(4326)

    monkeypatch.setattr(directed_prism, "fetch_or_cache_osm_roads", fetch)
    with pytest.raises(ValueError, match="use_osm"):
        compute(start, end)
    with pytest.raises(ValueError, match="use_osm"):
        compute(start, end, roads=roads, use_osm=True)
    with pytest.raises(ValueError, match="No roads"):
        compute(start, end, roads={"type": "FeatureCollection", "features": []})
    with pytest.raises(ValueError, match="120-minute"):
        compute(start, {**end, "timestamp": "2025-01-01T12:10Z"}, use_osm=True)
    assert calls == []
    compute(start, end, use_osm=True)
    assert calls == ["directed-walking"]
