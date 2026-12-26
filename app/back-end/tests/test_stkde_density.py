import numpy as np
import pytest
from scipy.spatial import cKDTree

from app.models import STKDEOptions
from app.tools.stkde import _point_weights, _spatial_density
from app.utils import geojson_to_gdf


def _walk(minutes, users=None):
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [-79.38 + i * 0.001, 43.65 + 0.002 * (i % 2)],
                },
                "properties": {"user": users[i] if users else "one", "t": 1748779200 + t * 60},
            }
            for i, t in enumerate(minutes)
        ],
    }


def _run(client, data, **options):
    return client.post(
        "/api/v1/tools/stkde/execute",
        json={
            "attributes": {"time": "t"},
            "options": options,
            "data": data,
        },
    ).get_json()


def test_auto_resolves_gaps_and_reports_metric_fields(client):
    data = _walk(range(0, 121, 2))
    opts = {"temporalBandwidth": 300, "spatialBandwidthMeters": 230, "cellSizeMeters": 80}
    manual = _run(client, data, nTimeSlices=10, **opts)
    assert manual["runMeta"]["stkde"]["coveredPoints"] < 61
    assert manual["runMeta"]["warnings"]
    out = _run(client, data, nTimeSlices=0, **opts)
    report = out["runMeta"]["stkde"]
    assert report["sliceCount"] == 14
    assert report["coveredPoints"] == report["inputPoints"] == 61
    assert report["spatialBandwidthMeters"] == 230
    assert report["temporalBandwidthSeconds"] == 300
    assert out["runMeta"]["params"]["nTimeSlices"] == 0
    assert not out["runMeta"]["warnings"]
    assert len(out["runMeta"]["summary"]["bbox"]) == 4
    for band, layer in enumerate(out["outputs"]):
        for feature in layer["features"]:
            p = feature["properties"]
            assert p["density"] >= report["thresholds"][band]
            assert p["density_unit"] == "points/km²/h"
            assert p["time_slice_count"] == 14
            assert p["_timestamp"] == report["sliceTimesMs"][p["time_slice_index"]]


def test_fixed_empty_keeps_ground_and_trajectory(client):
    out = _run(
        client,
        _walk(range(0, 31, 2)),
        timeSliceMethod="fixed_duration",
        sliceDurationHours=24,
        showTrajectory=True,
        groundProjection=True,
    )
    assert [len(fc["features"]) for fc in out["outputs"][:3]] == [0, 0, 0]
    assert out["outputs"][3]["features"][0]["properties"]["density_unit"] == "points/km²"
    assert len(out["outputs"][4]["features"]) == 16
    assert out["runMeta"]["stkde"]["coveredPoints"] == 0
    assert any("No 3D hotspots" in w for w in out["runMeta"]["warnings"])


def test_per_person_weights_split_duplicates_and_skip_long_gaps():
    minutes = [10, 0, 10, 0, 4, 60]
    points = geojson_to_gdf(_walk(minutes, ["A", "A", "A", "B", "B", "A"]))
    warnings = []

    def weights(measure):
        return _point_weights(
            points,
            np.array(minutes) * 60,
            STKDEOptions(densityMeasure=measure, userIdField="user"),
            warnings,
        )[0]

    np.testing.assert_allclose(weights("time_weighted"), [2.5, 5, 2.5, 2, 2, 0])
    assert "Excluded 1" in warnings[0]
    np.testing.assert_allclose(weights("person_normalized"), [0.25, 0.25, 0.25, 0.5, 0.5, 0.25])


def test_density_modes_require_safe_grouping_and_apply_to_ground(client):
    data = _walk([0, 2, 8, 30, 50])
    assert not _run(client, data, densityMeasure="time_weighted")["success"]
    assert not _run(client, data, densityMeasure="person_normalized")["success"]
    out = _run(
        client, data, densityMeasure="time_weighted", singlePerson=True, groundProjection=True
    )
    assert out["runMeta"]["stkde"]["totalWeight"] == 8
    assert out["outputs"][3]["features"][0]["properties"]["density_unit"] == "person-min/km²"
    normalized = _run(client, data, densityMeasure="person_normalized", userIdField="user")
    assert normalized["runMeta"]["stkde"]["totalWeight"] == pytest.approx(1)


def test_single_instant_and_timezone_are_stable(client):
    data = _walk([0, 0])
    data["features"][0]["properties"]["t"] = "2025-06-01T08:00:00-04:00"
    data["features"][1]["properties"]["t"] = "2025-06-01T12:00:00Z"
    out = _run(client, data, nTimeSlices=0)
    assert out["runMeta"]["stkde"]["sliceTimesMs"] == [1748779200000]
    assert out["runMeta"]["stkde"]["coveredPoints"] == 2
    assert out["metadata"]["featureCount"] > 0


def test_fine_grid_and_slice_limits_are_visible(client):
    out = _run(client, _walk([0, 60]), nTimeSlices=9999, cellSizeMeters=0.01, temporalBandwidth=1)
    report = out["runMeta"]["stkde"]
    assert report["sliceCount"] == 240
    assert report["cellSizeMeters"] > 0.01
    assert report["gridCells"] * 240 <= 1_000_000
    assert any("Grid cells increased" in w for w in out["runMeta"]["warnings"])


def test_sparse_metric_kernel_matches_dense_including_duplicates_and_zero_weights():
    xy = np.array([[10, 0], [10, 0], [0, 10], [110, 100]], dtype=float)
    weights = np.array([2.0, 0.5, 0.0, 1.0])
    grid = np.array([[0, 0], [10, 0], [100, 100], [200, 200]])
    distance = np.linalg.norm(grid[:, None, :] - xy[None, :, :], axis=2)
    expected = (np.maximum(0, 1 - (distance / 20) ** 2) ** 2 @ weights) * 3e6 / (np.pi * 400)
    np.testing.assert_allclose(_spatial_density(cKDTree(grid), xy, weights, 20), expected)
