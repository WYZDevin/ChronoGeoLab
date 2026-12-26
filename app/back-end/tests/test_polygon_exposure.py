"""Check both GIS result formats against independently calculable exposure examples."""

from math import log10

import pytest

URL = "/api/v1/exposure/polygons"
ORIGIN = 1_735_725_600_000  # 10:00 UTC
A = [-79.38, 43.65]
B = [-79.379, 43.65]


def feature(kind, coords, **properties):
    return {
        "type": "Feature",
        "geometry": {"type": kind, "coordinates": coords},
        "properties": properties,
    }


def collection(*features):
    return {"type": "FeatureCollection", "features": list(features)}


def zone(value, **properties):
    return feature(
        "Polygon",
        [[[-79.39, 43.64], [-79.37, 43.64], [-79.37, 43.66], [-79.39, 43.66], [-79.39, 43.64]]],
        reading=value,
        **properties,
    )


def path():
    return collection(
        feature("LineString", [A, B], time_value="2025-01-01T10:59:00Z", duration_seconds=120)
    )


def report(client, track, *zones, kind="path", averaging="arithmetic", status=200):
    response = client.post(
        URL,
        json={
            "track": track,
            "kind": kind,
            "environment": collection(*zones),
            "indicator": "reading",
            "averaging": averaging,
        },
    )
    assert response.status_code == status, response.data
    assert response.json["success"] == (status == 200)
    assert b"NaN" not in response.data
    return response.json["rows"] if status == 200 else response.json["error"]


def test_cube_keeps_ids_time_and_missing_values(client):
    # Two minutes for A across an hour change. B only has one minute in the first
    # hour. C has an unmatched minute. All three are stationary.
    fixes = []
    for person, sec, x in [("01", 120, -79.38), ("1", 60, -79.38), ("C", 60, -79.36)]:
        for offset in [0, sec]:
            fixes.append(feature("Point", [x, 43.65], uid=person, t=ORIGIN / 1000 + 3540 + offset))
    response = client.post(
        "/api/v1/tools/space-time-cube/execute",
        json={
            "data": collection(*fixes),
            "attributes": {"time": "t"},
            "options": {"userIdField": "uid", "timeSlices": 1, "cubeMeasure": "person_minutes"},
        },
    )
    assert response.status_code == 200, response.data
    track = response.json["outputs"][1]
    zones = [zone(0, hour=10), zone(30, hour=11)]
    pooled, *people = report(client, track, *zones)
    assert pooled["scope"] == "pooled"
    assert pooled["exposure"] == pytest.approx(10)
    assert pooled["coverage"] == pytest.approx(0.75)
    assert pooled["totalWeight"] == 240
    assert {p["person"]: p["exposure"] for p in people} == {"01": 15, "1": 0, "C": None}
    db = report(client, track, *zones, averaging="energy")[0]
    assert db["exposure"] == pytest.approx(10 * log10((1000 + 2) / 3))


def test_legacy_path_and_partial_or_no_matches(client):
    (row,) = report(client, path(), zone(0, hour=10), zone(None, hour=11))
    assert row["exposure"] == 0
    assert row["coveredWeight"] == pytest.approx(60)
    assert row["coverage"] == pytest.approx(0.5)
    (no_match,) = report(client, path(), zone(100, hour=12))
    assert no_match["exposure"] is None and no_match["coverage"] == 0


def prism(stationary=False):
    start = ORIGIN + 3_540_000
    anchors = [
        feature(
            "Point",
            xy,
            anchor_role=role,
            _dataset_type="prism-anchors",
            _timestamp=start + i * 120_000,
            time_slices=3,
        )
        for i, (role, xy) in enumerate(
            [("start_anchor", A), ("end_anchor", A if stationary else B)]
        )
    ]
    # Uniform 60-second dwell, shifting from [0,60] at A to [60,120] at B.
    network = (
        feature("Point", A, _dataset_type="network-pna", windows_sec=[[0, 120]])
        if stationary
        else feature(
            "MultiLineString",
            [[A, B]],
            _dataset_type="network-pna",
            windows_sec=[[0, 60, 60, 120, 0]],
        )
    )
    return collection(network, *anchors)


@pytest.mark.parametrize("stationary", [False, True])
def test_hourly_network_integrates_both_hours_and_samples_in_utc(client, stationary):
    rows = report(client, prism(stationary), zone(10, hour=10), zone(30, hour=11), kind="prism")
    network, *slices = rows
    assert network["weight"] == "pdt"
    assert network["weightUnit"] == ("s" if stationary else "m·s")
    assert network["exposure"] == pytest.approx(20)
    assert network["coverage"] == pytest.approx(1)
    assert [s["slice"] for s in slices] == [0, 1, 2]
    assert [s["exposure"] for s in slices] == [10, 30, 30]
    assert slices[0]["weightUnit"] == "points"
    partial = report(client, prism(stationary), zone(10, hour=10), kind="prism")
    assert partial[0]["coverage"] == pytest.approx(0.5)
    assert partial[0]["exposure"] == 10
    assert partial[-1]["exposure"] is None


def test_real_packed_prism_includes_length_baseline_and_slices(client):
    response = client.post(
        "/api/v1/tools/space-time-prism/execute",
        json={
            "options": {
                "prismMode": "network-hull",
                "speedMode": "walking",
                "timeSlices": 3,
                "_anchorA": {"lng": A[0], "lat": A[1], "timestamp": ORIGIN},
                "_anchorB": {"lng": B[0], "lat": B[1], "timestamp": ORIGIN + 600_000},
                "roadNetworkData": collection(feature("LineString", [A, B], highway="residential")),
            }
        },
    )
    assert response.status_code == 200, response.data
    result = collection(*(f for layer in response.json["outputs"] for f in layer["features"]))
    dwell, length, *slices = report(client, result, zone(12), kind="prism")
    assert dwell["weight"] == "pdt" and length["weight"] == "length"
    assert length["totalWeight"] > 75
    assert dwell["totalWeight"] > length["totalWeight"] * 500
    assert [s["weight"] for s in slices] == ["uniform", "length", "uniform"]
    assert [s["exposure"] for s in slices] == pytest.approx([12, 12, 12])


def test_reject_wrong_geometry_time_and_windows(client):
    assert client.post(URL, json={}).status_code == 422
    assert "overlap" in report(client, path(), zone(1), zone(2), status=400)
    assert "hour" in report(client, path(), zone(1, hour=24), status=400)
    assert "Polygon" in report(client, path(), feature("Point", A, reading=1), status=400)
    assert "duration" in report(
        client, collection(feature("LineString", [A, B])), zone(1), status=400
    )
    bad = prism()
    bad["features"][0]["properties"]["windows_sec"] = [[0, 500, 1, 60, 5]]
    assert "budget" in report(client, bad, zone(1), kind="prism", status=400)
    bad["features"][0]["properties"]["windows_sec"] = []
    assert "fragment" in report(client, bad, zone(1), kind="prism", status=400)
