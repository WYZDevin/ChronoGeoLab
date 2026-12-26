"""Dynamic exposure uses UTC path intervals and a separate, stateless sampling pass."""

import pytest

from .test_cube_presence import URL, fix


def request(points, **options):
    return {
        "attributes": {"time": "when"},
        "data": {"type": "FeatureCollection", "features": points},
        "options": {
            "cubeMeasure": "dynamic_exposure",
            "envField": "pm25_ug_m3",
            "userIdField": "person",
            "maxGapMinutes": 60,
            "sampleStepSeconds": 3600,
            "groundProjection": True,
            "timeSlices": 1,
            **options,
        },
    }


def get_plan(client, body):
    response = client.post(URL, json=body)
    assert response.status_code == 200, response.json
    assert response.json["runMeta"]["summary"]["bbox"] is None
    assert not response.json["outputs"][0]["features"]
    return response.json["runMeta"]["exposurePlan"]


def finish(client, body, values, plan=None):
    plan = plan or get_plan(client, body)
    response = client.post(
        URL, json={**body, "exposureSamples": {"planId": plan["planId"], "values": values}}
    )
    assert response.status_code == 200, response.json
    result = response.json
    meta = result["runMeta"]
    assert "exposurePlan" not in meta and "exposureSamples" not in meta["params"]
    assert len(meta["summary"]["bbox"]) == 4
    return result, meta["dynamicExposure"]


def test_weighted_mean_integral_missing_hours_and_threshold(client):
    body = request([fix(0), fix(600), fix(2400), fix(3600)], exposureThreshold=10, timeSlices=6)
    result, report = finish(client, body, [10, 30, None])
    total = report["total"]
    assert total["durationSeconds"] == 3600
    assert total["matchedSeconds"] == 2400
    assert total["missingTimeSeconds"] == 1200
    assert total["coverage"] == pytest.approx(2 / 3)
    assert total["plannedSeconds"] is total["matchedShareOfPlan"] is None
    assert total["mean"] == 25
    assert total["integral"] == pytest.approx(16 + 2 / 3)
    assert total["aboveThresholdSeconds"] == 1800
    assert report["unit"] == "µg/m³"
    assert report["people"] == [{"person": "A", **total}]
    assert result["runMeta"]["warnings"]
    stack, paths, ground = result["outputs"]
    assert ground["features"][0]["properties"]["env_value"] == 25
    assert ground["features"][0]["properties"]["above_threshold_minutes"] == 30
    assert sum(f["properties"]["matched_minutes"] for f in stack["features"]) == 40
    assert paths["features"][-1]["properties"]["env_exposure"] is None
    assert stack["features"][-1]["properties"]["env_value"] is None


def test_sampling_splits_hour_and_survives_new_display_grid(client):
    body = request([fix(3300), fix(3900, 0.01)], sampleSpacingMeters=300)
    plan = get_plan(client, body)
    assert len(plan["points"]) == 4
    assert [p[0] for p in plan["points"]] == pytest.approx([0.00125, 0.00375, 0.00625, 0.00875])
    assert [p[2] for p in plan["points"]] == [1735728975, 1735729125, 1735729275, 1735729425]
    for size, slices in [(900, 1), (50, 13)]:
        body["options"].update(cellSizeMeters=size, timeSlices=slices)
        result, report = finish(client, body, [10, 10, 30, 30], plan)
        assert report["total"]["mean"] == 20
        for layer in [result["outputs"][0], result["outputs"][-1]]:
            assert sum(
                f["properties"]["exposure_integral"] or 0 for f in layer["features"]
            ) == pytest.approx(20 / 6)


def test_person_summaries_pool_matched_time_and_preserve_zero(client):
    body = request(
        [fix(0), fix(600), fix(0, person="B"), fix(1800, person="B"), fix(60, person="C")],
        exposureThreshold=0,
        observationStart="2025-01-01T10:00Z",
        observationEnd="2025-01-01T11:00Z",
    )
    _, report = finish(client, body, [0, 20])
    a, b, c = report["people"]
    assert a["mean"] == a["integral"] == a["aboveThresholdSeconds"] == 0
    assert b["mean"] == 20
    assert c["mean"] is c["coverage"] is None
    assert a["coverage"] == 1
    assert a["matchedShareOfPlan"] == pytest.approx(1 / 6)
    assert c["matchedShareOfPlan"] == 0
    assert report["total"]["plannedSeconds"] == 3 * 3600
    assert report["total"]["matchedShareOfPlan"] == pytest.approx(2400 / 10800)
    assert report["total"]["mean"] == 15
    assert report["total"]["aboveThresholdSeconds"] == 1800


def test_strict_gaps_and_area_do_not_become_missing_environment(client):
    body = request(
        [fix(0), fix(600, 0.01), fix(3600, 0.01)], maxGapMinutes=15, sampleSpacingMeters=2000
    )
    body["researchArea"] = {
        "type": "Feature",
        "properties": {},
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[0.002, -1], [0.008, -1], [0.008, 1], [0.002, 1], [0.002, -1]]],
        },
    }
    result, report = finish(client, body, [50])
    assert report["total"]["matchedSeconds"] == pytest.approx(360)
    assert report["total"]["coverage"] == 1
    assert report["total"]["integral"] == pytest.approx(5)
    assert report["total"]["aboveThresholdSeconds"] is None
    assert result["runMeta"]["trajectoryQuality"]["total"]["gapSeconds"] == 3000


def test_all_missing_is_not_zero(client):
    body = request([fix(0), fix(120), fix(180), fix(420)], exposureThreshold=10)
    result, report = finish(client, body, [None, "too_far", "invalid_value"])
    total = report["total"]
    assert total["missingTimeSeconds"] == 120
    assert total["tooFarSeconds"] == 60
    assert total["invalidValueSeconds"] == 240
    assert total["mean"] is total["integral"] is total["aboveThresholdSeconds"] is None
    assert total["coverage"] == 0
    assert result["outputs"][0]["features"][0]["properties"]["env_value"] is None
    assert result["runMeta"]["warnings"]


def test_noise_uses_energy_average(client):
    body = request([fix(0), fix(600), fix(1200)], envField="noise_db", exposureThreshold=75)
    _, report = finish(client, body, [60, 80])
    assert report["averaging"] == "energy"
    assert report["total"]["mean"] == pytest.approx(77.0329, abs=0.0001)
    assert report["total"]["integral"] is None
    assert report["total"]["aboveThresholdSeconds"] == 600


def test_validate_plan_length_indicator_and_sampling(client):
    body = request([fix(0), fix(600)], sampleStepSeconds=300)
    plan = get_plan(client, body)
    assert len(plan["points"]) == 2
    for plan_id, values in [("foreign", [1, 2]), (plan["planId"], [10])]:
        body["exposureSamples"] = {"planId": plan_id, "values": values}
        assert client.post(URL, json=body).status_code == 400
    body["exposureSamples"]["values"] = [1, 2]
    body["options"]["envField"] = "other"
    assert client.post(URL, json=body).status_code == 400
    assert client.post(URL, json=request([fix(0)])).status_code == 400
    assert client.post(URL, json=request([fix(0), fix(60)], envField="")).status_code == 400
    assert client.post(URL, json=request([fix(0), fix(60)], maxMatchMeters=0)).status_code == 400
