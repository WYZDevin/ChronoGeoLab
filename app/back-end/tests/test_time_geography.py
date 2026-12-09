import pytest

from app.constants import PROCESSED_HEIGHT_FIELD, PROCESSED_NEIGHBORS_FIELD, PROCESSED_TIME_FIELD
from app.tools.time_geography import _haversine


def _stay_feature(timestamp, user="alice", label="home", lon=-122.42):
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [lon, 37.78]},
        "properties": {"timestamp": timestamp, "user": user, "label": label},
    }


def _post_stays(client, features, **options):
    return client.post(
        "/api/v1/tools/time-geography/execute",
        json={
            "data": {"type": "FeatureCollection", "features": features},
            "attributes": {"time": "timestamp"},
            "options": {"visualizeStay": True, "userIdField": "user", **options},
        },
    )


def test_time_geography_basic(client, sample_points):
    resp = client.post(
        "/api/v1/tools/time-geography/execute",
        json={
            "data": sample_points,
            "attributes": {"time": "timestamp"},
        },
    )
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert data["toolId"] == "time-geography"

    # Should produce one FeatureCollection (no stay detection)
    assert len(data["outputs"]) == 1

    fc = data["outputs"][0]
    assert fc["type"] == "FeatureCollection"
    assert len(fc["features"]) == 3

    bbox = data["runMeta"]["summary"]["bbox"]
    assert bbox is not None
    assert len(bbox) == 4

    # Check processed properties
    props = fc["features"][0]["properties"]
    assert PROCESSED_TIME_FIELD in props
    assert PROCESSED_HEIGHT_FIELD in props
    assert PROCESSED_NEIGHBORS_FIELD in props
    assert "_time_progress" in props
    assert "_sequence" in props
    assert "_dataset_type" in props


def test_time_geography_missing_time_attr(client, sample_points):
    resp = client.post(
        "/api/v1/tools/time-geography/execute",
        json={
            "data": sample_points,
            "attributes": {"time": "nonexistent"},
        },
    )
    assert resp.status_code == 400
    assert resp.get_json()["success"] is False


def test_time_geography_no_time_attribute(client, sample_points):
    resp = client.post(
        "/api/v1/tools/time-geography/execute",
        json={"data": sample_points, "attributes": {}},
    )
    assert resp.status_code == 400
    assert resp.get_json()["success"] is False


def test_time_geography_stay_detection(client):
    """The fifth minute comes from the departure, whose position is excluded."""
    features = []
    # Cluster of 5 points at same location within 5 minutes
    for i in range(5):
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [-122.42, 37.78]},
                "properties": {"timestamp": f"2025-01-15T10:{i:02d}:00Z"},
            }
        )
    # One far-away point
    features.append(
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [-122.0, 37.0]},
            "properties": {"timestamp": "2025-01-15T10:05:00Z"},
        }
    )

    resp = client.post(
        "/api/v1/tools/time-geography/execute",
        json={
            "data": {"type": "FeatureCollection", "features": features},
            "attributes": {"time": "timestamp"},
            "options": {"visualizeStay": True},
        },
    )
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    # Should have 2 outputs: main + stay points
    assert len(data["outputs"]) == 2
    stay_fc = data["outputs"][1]
    assert len(stay_fc["features"]) == 1
    stay = stay_fc["features"][0]["properties"]
    assert stay["_stay_duration"] == 300
    assert stay["_stay_point_count"] == 5
    assert stay["_stay_end_ms"] == 1736935500000
    assert stay["_timestamp"] == stay["_original_timestamp_ms"] == 1736935350000
    assert stay[PROCESSED_TIME_FIELD] == 0.5
    assert stay_fc["features"][0]["geometry"]["coordinates"][:2] == pytest.approx([-122.42, 37.78])


@pytest.mark.parametrize("stay_field", ["label", ""])
@pytest.mark.parametrize("align", [False, True])
def test_stays_split_by_user_and_long_gaps(client, stay_field, align):
    features = [
        _stay_feature("2025-01-16T10:00:00Z", user="bob"),
        _stay_feature("2025-01-15T11:05:00Z", lon=-122.40),
        _stay_feature("2025-01-15T10:00:00Z"),
        _stay_feature("2025-01-16T10:05:00Z", user="bob", lon=-122.40),
        _stay_feature("2025-01-15T11:00:00Z"),
        _stay_feature("2025-01-15T10:05:00Z", lon=-122.40),
    ]
    resp = _post_stays(client, features, stayField=stay_field, alignUserTime=align)
    assert resp.status_code == 200
    data = resp.get_json()
    assert len(data["outputs"]) == 2
    assert len(data["runMeta"]["summary"]["bbox"]) == 4
    stays = [feature["properties"] for feature in data["outputs"][1]["features"]]
    assert [stay["_user_id"] for stay in stays] == ["alice", "alice", "bob"]
    assert [stay["_stay_start_ms"] for stay in stays] == [
        1736935200000, 1736938800000, 1737021600000,
    ]
    for stay in stays:
        assert stay["_dataset_type"] == "stay-point"
        assert stay["_stay_duration"] == 300
        assert stay["_stay_end_ms"] - stay["_stay_start_ms"] == 300_000
        assert stay["_stay_point_count"] == (2 if stay_field else 1)
        assert stay.get("_stay_label") == ("home" if stay_field else None)
    expected_bob_midpoint = (stays[0] if align else stays[2])["_stay_start_ms"] + 150_000
    assert stays[2]["_timestamp"] == expected_bob_midpoint
    assert stays[2]["_original_timestamp_ms"] == stays[2]["_stay_start_ms"] + 150_000
    if align:
        assert stays[2]["_elapsed_ms"] == 36_150_000
    else:
        assert "_elapsed_ms" not in stays[2]


def test_sliding_resets_after_short_stop_and_reuses_departure_as_next_start(client):
    features = [
        _stay_feature("2025-01-15T10:00:00Z"),
        _stay_feature("2025-01-15T10:04:59Z", lon=-122.40),
        _stay_feature("2025-01-15T10:09:59Z"),
        _stay_feature("2025-01-15T10:15:00Z", lon=-122.40),
    ]
    resp = _post_stays(client, features)
    assert resp.status_code == 200
    stays = resp.get_json()["outputs"][1]["features"]
    assert [f["properties"]["_stay_duration"] for f in stays] == [300, 301]
    assert [f["properties"]["longitude"] for f in stays] == [-122.40, -122.42]
    assert stays[0]["properties"]["_stay_end_ms"] == stays[1]["properties"]["_stay_start_ms"]


@pytest.mark.parametrize("include_last", [False, True])
def test_sliding_discards_open_stays_at_gaps_and_handles_each_users_tail(client, include_last):
    features = [
        _stay_feature("2025-01-15T10:00:00Z"),
        _stay_feature("2025-01-15T10:06:00Z"),
        _stay_feature("2025-01-15T10:21:00.001Z", lon=-122.40),
        _stay_feature("2025-01-15T10:26:00.001Z", lon=-122.4004),
        _stay_feature("2025-01-15T10:30:00Z", user="bob"),
        _stay_feature("2025-01-15T10:38:00Z", user="bob"),
        _stay_feature("2025-01-15T10:50:00Z", user="carol"),
    ]
    options = {"includeLastStay": True} if include_last else {}
    response = _post_stays(client, features, **options)
    assert response.status_code == 200
    outputs = response.json["outputs"]
    if not include_last:
        assert len(outputs) == 1
        return
    stays = [f["properties"] for f in outputs[1]["features"]]
    assert [(s["_user_id"], s["_stay_duration"]) for s in stays] == [("alice", 300), ("bob", 480)]
    assert stays[0]["_stay_point_count"] == 2
    assert stays[0]["longitude"] == pytest.approx(-122.4002)


def test_sliding_distance_and_max_gap_boundaries_are_inclusive(client):
    features = [
        _stay_feature("2025-01-15T10:00:00Z"),
        _stay_feature("2025-01-15T10:15:00Z", lon=-122.4195),
    ]
    meters = _haversine(-122.42, 37.78, -122.4195, 37.78)
    exact = _post_stays(client, features, stayDistanceThreshold=meters)
    assert exact.json["outputs"][1]["features"][0]["properties"]["_stay_duration"] == 900
    wider = _post_stays(client, features, stayDistanceThreshold=meters + 1)
    assert len(wider.json["outputs"]) == 1


def test_sliding_deduplicates_fixes_only_for_stays_and_wraps_longitude(client):
    features = [
        _stay_feature("2025-01-15T10:00:00Z", lon=179.9998),
        _stay_feature("2025-01-15T10:01:00Z", lon=179.9998),
        _stay_feature("2025-01-15T10:01:00Z", lon=179.9998),
        _stay_feature("2025-01-15T10:02:00Z", lon=-179.9998),
        _stay_feature("2025-01-15T10:05:00Z", lon=-179.9),
    ]
    response = _post_stays(client, features, show2D=True)
    assert response.status_code == 200
    path, ground, stays = response.json["outputs"]
    assert len(path["features"]) == len(ground["features"]) == len(features)
    assert len(response.json["runMeta"]["warnings"]) == 1
    stay = stays["features"][0]["properties"]
    assert stay["_stay_point_count"] == 3
    assert abs(stay["longitude"]) == pytest.approx(180, abs=1e-9)


def test_labeled_stays_skip_blank_labels_and_respect_custom_gap(client):
    features = [
        _stay_feature("2025-01-15T10:00:00Z", label=None),
        _stay_feature("2025-01-15T10:05:00Z", label=" "),
        _stay_feature("2025-01-15T10:06:00Z"),
        _stay_feature("2025-01-15T10:11:00Z"),
    ]
    too_short = _post_stays(client, features, stayField="label", timeWindow=299_999)
    assert too_short.status_code == 200
    assert len(too_short.get_json()["outputs"]) == 1

    exact_gap = _post_stays(client, features, stayField="label", timeWindow=300_000)
    assert exact_gap.status_code == 200
    stays = exact_gap.get_json()["outputs"][1]["features"]
    assert len(stays) == 1
    assert stays[0]["properties"]["_stay_label"] == "home"


def test_stay_duration_uses_actual_time_across_offset_changes(client):
    resp = _post_stays(client, [
        _stay_feature("2025-11-02T01:55:00-04:00"),
        _stay_feature("2025-11-02T01:00:00-05:00", lon=-122.40),
    ])
    assert resp.status_code == 200
    assert resp.get_json()["outputs"][1]["features"][0]["properties"]["_stay_duration"] == 300


@pytest.mark.parametrize(
    "options", [{"timeWindow": 0}, {"minStayMinutes": -1}, {"stayDistanceThreshold": 0}]
)
def test_invalid_stay_thresholds_return_bad_request(client, options):
    resp = _post_stays(client, [_stay_feature("2025-01-15T10:00:00Z")], **options)
    assert resp.status_code == 400
    assert resp.get_json()["success"] is False


def _two_user_payload(days_apart: int = 0):
    """Two users, 4 points each, optionally tracked `days_apart` days apart."""
    features = []
    for u, (user, day) in enumerate([("alice", 15), ("bob", 15 + days_apart)]):
        for i in range(4):
            features.append(
                {
                    "type": "Feature",
                    "geometry": {
                        "type": "Point",
                        "coordinates": [-122.42 + 0.01 * i + 0.05 * u, 37.78 + 0.01 * i],
                    },
                    "properties": {
                        "timestamp": f"2025-01-{day:02d}T1{i}:00:00Z",
                        "user": user,
                    },
                }
            )
    return {"type": "FeatureCollection", "features": features}


def test_time_geography_user_split(client):
    resp = client.post(
        "/api/v1/tools/time-geography/execute",
        json={
            "data": _two_user_payload(),
            "attributes": {"time": "timestamp"},
            "options": {"userIdField": "user"},
        },
    )
    assert resp.status_code == 200
    data = resp.get_json()
    feats = data["outputs"][0]["features"]
    assert len(feats) == 8

    # Points are sorted user-major; neighbors must never cross the user boundary
    by_index = {f["properties"]["_sequence"]: f["properties"] for f in feats}
    for i, props in by_index.items():
        for nb in props[PROCESSED_NEIGHBORS_FIELD]:
            assert by_index[nb]["_user_id"] == props["_user_id"]

    # Each user gets a distinct color
    colors = {tuple(p["color_rgba"]) for p in by_index.values()}
    assert len(colors) == 2


def test_time_geography_show2d(client, sample_points):
    resp = client.post(
        "/api/v1/tools/time-geography/execute",
        json={
            "data": sample_points,
            "attributes": {"time": "timestamp"},
            "options": {"show2D": True},
        },
    )
    assert resp.status_code == 200
    data = resp.get_json()
    assert len(data["outputs"]) == 2
    ground = data["outputs"][1]
    for f in ground["features"]:
        assert f["properties"]["_dataset_type"] == "time-geography-trajectory-2d"
        assert f["properties"][PROCESSED_HEIGHT_FIELD] == 0
        assert f["geometry"]["coordinates"][2] == 0


def test_time_geography_align_user_time(client):
    data = _two_user_payload(days_apart=10)
    data["features"][4]["properties"]["timestamp"] = "2025-01-25T09:30:00Z"
    resp = client.post(
        "/api/v1/tools/time-geography/execute",
        json={
            "data": data,
            "attributes": {"time": "timestamp"},
            "options": {"userIdField": "user", "alignUserTime": True, "show2D": True},
        },
    )
    assert resp.status_code == 200
    for layer in resp.get_json()["outputs"]:
        alice = layer["features"][0]["properties"]
        bob = layer["features"][4]["properties"]
        assert alice["_elapsed_ms"] == 36_000_000
        assert bob["_elapsed_ms"] == 34_200_000
        assert alice["_original_timestamp_ms"] == alice["_timestamp"]
        assert alice["_timestamp"] - bob["_timestamp"] == 1_800_000
        assert bob["_original_timestamp_ms"] - bob["_timestamp"] == 10 * 86_400_000


def test_time_geography_mixed_timestamp_formats(client):
    """Pandas >=2 infers the format from the first row and then raises on the
    rest — files mixing "09/15/2022 00:02" with "2022-09-15 00:02:35" must parse."""
    stamps = [
        "09/15/2022 00:02",
        "2022-09-15 00:02:35",
        "09/15/2022 00:05",
        "2022-09-15 00:07:10",
    ]
    features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [-122.42 + 0.01 * i, 37.78]},
            "properties": {"timestamp": ts},
        }
        for i, ts in enumerate(stamps)
    ]
    resp = client.post(
        "/api/v1/tools/time-geography/execute",
        json={
            "data": {"type": "FeatureCollection", "features": features},
            "attributes": {"time": "timestamp"},
        },
    )
    assert resp.status_code == 200
    feats = resp.get_json()["outputs"][0]["features"]
    assert len(feats) == 4
    # All four parse onto the same day and stay in chronological order
    timestamps = [f["properties"]["_timestamp"] for f in feats]
    assert timestamps == sorted(timestamps)
    assert max(timestamps) - min(timestamps) < 86_400_000
