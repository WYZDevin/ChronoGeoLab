"""Regression tests for the Cube's person-time and quality modes."""

import pytest
from shapely.geometry import shape

URL = "/api/v1/tools/space-time-cube/execute"
START = 1735725600  # 2025-01-01 10:00 UTC


def fix(seconds, x=0, person="A", track="one"):
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [x, 0]},
        "properties": {"when": START + seconds, "person": person, "trip": track},
    }


def run(client, points, area=None, status=200, **options):
    response = client.post(
        URL,
        json={
            "data": {"type": "FeatureCollection", "features": points},
            "attributes": {"time": "when"},
            "researchArea": area,
            "options": {
                "cubeMeasure": "person_minutes",
                "userIdField": "person",
                "timeSlices": 1,
                "cellSizeMeters": 200,
                **options,
            },
        },
    )
    assert response.status_code == status, response.json.get("error")
    return response.json


def props(result, index=0):
    return [feature["properties"] for feature in result["outputs"][index]["features"]]


def test_preview_matches_execution_and_preserves_empty_cells(client):
    points = [fix(0), fix(720, 0.012), fix(2400, 0.012), fix(3000, 0.012)]
    opts = {
        "observationStart": "2025-01-01T10:00",
        "observationEnd": "2025-01-01T11:00Z",
        "timeSlices": 6,
        "groundProjection": True,
    }
    preview = run(client, points, qualityPreview=True, **opts)
    assert preview["runMeta"]["summary"] == {"bbox": None, "inputCount": 4, "outputCount": 0}
    quality = preview["runMeta"]["trajectoryQuality"]
    summary = quality["total"]
    assert summary["retainedSeconds"] == 1320
    assert summary["strictSeconds"] == 1320
    assert summary["qualityIndex"] == 36.67
    assert summary["spanSeconds"] == 3000
    assert summary["plannedSeconds"] == 3600
    assert summary["gapSeconds"] == 1680
    assert summary["outsideSpanSeconds"] == 600
    assert [s["seconds"] for s in summary["scenarios"]] == [0, 1320, 3000]
    assert [p["status"] for p in quality["people"][0]["timeline"]] == [
        "retained",
        "gap",
        "retained",
        "outsideSpan",
    ]
    result = run(client, points, **opts)
    assert len(result["runMeta"]["summary"]["bbox"]) == 4
    assert result["runMeta"]["trajectoryQuality"]["total"] == {**summary, "inAreaSeconds": 1320}
    cells = props(result)
    assert any(c["count"] == 0 and c["person_minutes"] > 0 for c in cells)
    assert sum(c["count"] for c in cells) == 4
    for index, minutes in enumerate([10, 2, 0, 0, 10, 0]):
        assert sum(
            c["person_minutes"] for c in cells if c["time_slice_index"] == index
        ) == pytest.approx(minutes)
    assert sum(c["person_minutes"] for c in props(result, 2)) == pytest.approx(22)
    assert [c["duration_seconds"] for c in props(result, 1)] == [600, 120, 600]
    linear = run(client, points, gapHandling="linear", **opts)
    assert linear["runMeta"]["trajectoryQuality"]["total"]["interpolatedGapSeconds"] == 1680
    assert linear["runMeta"]["trajectoryQuality"]["total"]["qualityIndex"] == 36.67
    assert linear["runMeta"]["warnings"]
    assert sum(c["person_minutes"] for c in props(linear)) == pytest.approx(50)


def test_quality_index_pools_time_and_tracks_custom_gap_limits(client):
    points = [fix(0), fix(300), fix(0, person="B"), fix(900, person="B")]
    report = run(client, points, maxGapMinutes=10, qualityPreview=True)["runMeta"][
        "trajectoryQuality"
    ]
    assert [row["qualityIndex"] for row in report["people"]] == [100, 0]
    assert report["total"]["qualityIndex"] == 25
    assert report["total"]["strictSeconds"] == 300
    assert report["total"]["plannedSeconds"] is None
    assert run(client, points)["runMeta"]["trajectoryQuality"]["total"]["qualityIndex"] == 100


def test_quality_index_distinguishes_unknown_span_from_zero_coverage(client):
    assert run(client, [fix(0)])["runMeta"]["trajectoryQuality"]["total"]["qualityIndex"] is None
    scheduled = run(
        client, [fix(0)], observationStart="2025-01-01T10:00", observationEnd="2025-01-01T11:00"
    )
    assert scheduled["runMeta"]["trajectoryQuality"]["total"]["qualityIndex"] == 0


def test_simultaneous_people_repeated_on_ground(client):
    points = [fix(t, person=p) for t in (0, 300, 600) for p in ("A", "B")]
    result = run(
        client, points, cubeMeasure="unique_individuals", timeSlices=2, groundProjection=True
    )
    assert [c["unique_individuals"] for c in props(result)] == [2, 2]
    assert [c["person_minutes"] for c in props(result)] == [10, 10]
    assert props(result, 2)[0]["unique_individuals"] == 2
    assert props(result, 2)[0]["person_minutes"] == 20
    assert props(result, 2)[0]["cube_measure"] == "unique_individuals"
    assert result["runMeta"]["trajectoryQuality"]["total"]["plannedSeconds"] is None


def test_conflicting_timestamps_and_duplicate_fixes(client):
    points = [fix(300), fix(0), fix(0), fix(600), fix(600, 1), fix(900)]
    result = run(client, points)
    summary = result["runMeta"]["trajectoryQuality"]["total"]
    assert summary["duplicates"] == summary["conflicts"] == summary["outOfOrder"] == 1
    assert summary["retainedSeconds"] == 300
    assert summary["breakSeconds"] == 600
    assert sum(c["count"] for c in props(result)) == 6
    assert len(props(result, 1)) == 1


def test_sessions_and_overlap(client):
    points = [fix(0), fix(600), fix(300, track="two"), fix(900, track="two")]
    same = run(client, points, trackIdField="trip")
    assert same["runMeta"]["trajectoryQuality"]["total"]["retainedSeconds"] == 900
    points[2] = fix(300, 0.2, track="two")
    different = run(client, points, trackIdField="trip")
    summary = different["runMeta"]["trajectoryQuality"]["total"]
    assert summary["overlapSeconds"] == 300
    assert summary["retainedSeconds"] == 600
    separate = run(
        client, [fix(0), fix(300, track="two")], trackIdField="trip", gapHandling="linear"
    )
    assert separate["runMeta"]["trajectoryQuality"]["total"]["breakSeconds"] == 300
    assert len(separate["outputs"]) == 1


def test_inclusive_limit_and_window_before_clipping(client):
    points = [fix(0), fix(900), fix(1801)]
    summary = run(client, points)["runMeta"]["trajectoryQuality"]["total"]
    assert summary["retainedSeconds"] == 900
    assert summary["gapSeconds"] == 901
    window = run(
        client,
        points,
        observationStart="2025-01-01T10:29:01Z",
        observationEnd="2025-01-01T10:31:00Z",
    )
    assert window["runMeta"]["trajectoryQuality"]["total"]["gapSeconds"] == 60
    assert props(window)[0]["person_minutes"] == 0
    inside = run(
        client,
        points,
        observationStart="2025-01-01T11:02:00+01:00",
        observationEnd="2025-01-01T10:03:00Z",
    )
    assert props(inside)[0]["person_minutes"] == 1
    assert props(inside)[0]["count"] == 0


def test_research_area_clips_path_before_accumulation(client):
    area = {
        "type": "Feature",
        "properties": {},
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[0.002, -1], [0.008, -1], [0.008, 1], [0.002, 1], [0.002, -1]]],
        },
    }
    result = run(client, [fix(0), fix(600, 0.01)], area=area, groundProjection=True)
    summary = result["runMeta"]["trajectoryQuality"]["total"]
    assert summary["retainedSeconds"] == 600
    assert summary["inAreaSeconds"] == pytest.approx(360)
    assert summary["qualityIndex"] == 100
    assert sum(p["count"] for p in props(result)) == 0
    assert sum(p["person_minutes"] for p in props(result)) == pytest.approx(6)
    assert sum(p["person_minutes"] for p in props(result, 2)) == pytest.approx(6)
    assert shape(result["outputs"][1]["features"][0]["geometry"]).length == pytest.approx(0.006)


def test_bad_rows_break_instead_of_connecting(client):
    invalid = fix(60, 200)
    result = run(client, [fix(0), invalid, fix(120)])
    summary = result["runMeta"]["trajectoryQuality"]["total"]
    assert summary["invalidPositions"] == 1
    assert summary["retainedSeconds"] == 0
    invalid["properties"]["when"] = "bad"
    result = run(client, [fix(0), invalid, fix(120)])
    assert result["runMeta"]["trajectoryQuality"]["total"]["invalidTimes"] == 1
    assert result["runMeta"]["warnings"]
    assert len(result["outputs"]) == 1


@pytest.mark.parametrize(
    "options",
    [
        {"maxGapMinutes": 0},
        {"gapHandling": "invalid"},
        {"userIdField": ""},
        {"trackIdField": "missing"},
        {"observationStart": "2025-01-01"},
        {"alignUserTime": True},
        {"envField": "exposure"},
    ],
)
def test_invalid_options(client, options):
    assert run(client, [fix(0)], status=400, **options)["error"]


def test_single_fix_and_legacy_mode(client):
    points = [fix(0)]
    result = run(client, points, userIdField="", singlePerson=True)
    assert props(result)[0]["person_minutes"] == 0
    assert props(result)[0]["unique_individuals"] == 0
    assert result["runMeta"]["trajectoryQuality"]["total"]["spanSeconds"] == 0
    legacy = run(client, points, cubeMeasure="point_count")
    assert "trajectoryQuality" not in legacy["runMeta"]
    assert "person_minutes" not in props(legacy)[0]


def test_exact_grid_crossing_and_densification(client):
    def point(minutes, meters):
        return fix(minutes * 60, meters / 111_320)

    endpoints = [point(0, 400), point(12, 1600), point(40, 1600), point(50, 1600)]
    dense = [endpoints[0], point(3, 700), point(6, 1000), *endpoints[1:]]
    for observations in [endpoints, dense]:
        result = run(
            client,
            observations,
            timeSlices=6,
            cellSizeMeters=1000,
            observationStart="2025-01-01T10:00",
            observationEnd="2025-01-01T11:00",
        )
        cells = props(result)
        assert [p["time_slice_index"] for p in cells] == [0, 0, 1, 4, 5]
        assert [p["person_minutes"] for p in cells] == pytest.approx([6, 4, 2, 10, 0])
        assert sum(p["count"] for p in cells) == len(observations)


def test_stationary_on_boundary_and_polygon_hole(client):
    area = {
        "type": "Feature",
        "properties": {},
        "geometry": {
            "type": "Polygon",
            "coordinates": [
                [[0, -1], [0.01, -1], [0.01, 1], [0, 1], [0, -1]],
                [[0.004, -0.5], [0.006, -0.5], [0.006, 0.5], [0.004, 0.5], [0.004, -0.5]],
            ],
        },
    }
    result = run(client, [fix(0), fix(300), fix(900, 0.01)], area=area, timeSlices=3)
    assert sum(p["person_minutes"] for p in props(result)) == pytest.approx(13)
    assert result["runMeta"]["trajectoryQuality"]["total"]["inAreaSeconds"] == 780


def test_actual_elapsed_time_through_daylight_saving_change(client):
    points = [fix(0), fix(60)]
    points[0]["properties"]["when"] = "2026-03-08T01:55:00-05:00"
    points[1]["properties"]["when"] = "2026-03-08T03:05:00-04:00"
    result = run(
        client,
        points,
        observationStart="2026-03-08T00:00:00-05:00",
        observationEnd="2026-03-09T00:00:00-04:00",
    )
    summary = result["runMeta"]["trajectoryQuality"]["total"]
    assert summary["plannedSeconds"] == 23 * 3600
    assert summary["retainedSeconds"] == 600
