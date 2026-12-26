import pytest


def test_discover_analysis_operations(client):
    spec = client.get("/api/v1/openapi.json", base_url="https://gis.example/lab").get_json()
    assert spec["servers"] == [{"url": "https://gis.example/lab/api/v1"}]
    tools = client.get("/api/v1/tools").get_json()["tools"]
    assert set(spec["paths"]) == {
        "/exposure/polygons", *(f"/tools/{tool['id']}/execute" for tool in tools)
    }
    exposure = spec["paths"]["/exposure/polygons"]["post"]
    assert exposure["operationId"] == "estimate_polygon_exposure"
    assert exposure["responses"]["200"]["content"]["application/json"]["schema"] == {
        "$ref": "#/components/schemas/PolygonReport"
    }
    schemas = spec["components"]["schemas"]

    def resolve(ref):
        prefix = "#/components/schemas/"
        assert ref.startswith(prefix)
        return schemas[ref.removeprefix(prefix)]

    for tool in tools:
        path = spec["paths"][f"/tools/{tool['id']}/execute"]
        assert set(path) == {"post"}
        operation = path["post"]
        assert operation["operationId"] == "run_" + tool["id"].replace("-", "_")
        assert operation["description"] == tool["description"]
        body = operation["requestBody"]["content"]["application/json"]["schema"]
        params = resolve(body["$ref"])
        options = resolve(params["properties"]["options"]["$ref"])["properties"]
        formats = operation["responses"]["200"]["content"]
        assert ("application/x-ndjson" in formats) == (tool["id"] == "space-time-prism")
        if tool["id"] == "space-time-prism":
            option_schema = resolve(params["properties"]["options"]["$ref"])
            assert set(option_schema["required"]) == {"_anchorA", "_anchorB"}
            assert options["prismMode"]["const"] == "network-hull"
            assert options["roadSearch"]["enum"] == ["full", "adaptive"]
        else:
            assert set(params["required"]) == {"data", "attributes"}
            assert (
                resolve(params["properties"]["data"]["$ref"])["properties"]["features"]["minItems"]
                == 1
            )
        if tool["id"] == "stkde":
            assert "nTimeSlices" in options and "timeSlices" not in options
        for status, model in [
            ("200", "ExecuteResponse"),
            ("400", "ErrorResponse"),
            ("422", "ErrorResponse"),
        ]:
            response = operation["responses"][status]["content"]["application/json"]["schema"]
            assert resolve(response["$ref"])["title"] == model


@pytest.mark.parametrize(
    ("operation_id", "options"),
    [
        ("run_time_geography", {"visualizeStay": True, "timeWindow": 900_000}),
        ("run_stkde", {"nTimeSlices": 2, "cellSizeMeters": 500}),
        ("run_space_time_cube", {"timeSlices": 2, "cellSizeMeters": 500}),
        (
            "run_space_time_prism",
            {
                "prismMode": "network-hull",
                "roadNetworkData": {"type": "FeatureCollection", "features": [{
                    "type": "Feature", "properties": {"highway": "residential"},
                    "geometry": {
                        "type": "LineString", "coordinates": [[-79.38, 43.65], [-79.379, 43.65]],
                    },
                }]},
                "_anchorA": {"lng": -79.38, "lat": 43.65, "timestamp": "2025-01-01T10:00:00Z"},
                "_anchorB": {"lng": -79.379, "lat": 43.65, "timestamp": "2025-01-01T10:08:00Z"},
                "timeSlices": 2,
            },
        ),
    ],
)
def test_call_discovered_operation(client, sample_points, operation_id, options):
    spec = client.get("/api/v1/openapi.json").get_json()
    path = next(
        path for path, item in spec["paths"].items() if item["post"]["operationId"] == operation_id
    )
    body = {"options": options, "sourceDatasetIds": ["test"]}
    if operation_id != "run_space_time_prism":
        body.update(data=sample_points, attributes={"time": "timestamp"})
    response = client.post(f"{spec['servers'][0]['url']}{path}", json=body)
    assert response.status_code == 200
    result = response.get_json()
    assert result["success"] is True
    assert all(layer["type"] == "FeatureCollection" for layer in result["outputs"])
    meta = result["runMeta"]
    assert meta["params"] == options and meta["sourceDatasetIds"] == ["test"]
    assert meta["summary"]["inputCount"] == len(body.get("data", {}).get("features", []))
    assert meta["summary"]["outputCount"] == result["metadata"]["featureCount"] > 0
    assert len(meta["summary"]["bbox"]) == 4 and isinstance(meta["warnings"], list)
