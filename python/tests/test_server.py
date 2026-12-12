"""Exercise the SDK as a real MCP stdio subprocess, including the model-facing payload."""

import asyncio
import json
import os
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from .conftest import EXAMPLES


async def exercise(tmp_path):
    params = StdioServerParameters(
        command=sys.executable,
        args=[
            "-m",
            "chronogeolab.server",
            "--workspace",
            str(tmp_path),
            "--inputs",
            str(EXAMPLES),
            "--allow-details",
            "--allow-export",
        ],
        env={
            k: os.environ[k]
            for k in ["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "CHRONOGEOLAB_API"]
            if k in os.environ
        },
    )
    async with stdio_client(params) as (read, write), ClientSession(read, write) as session:
        await session.initialize()
        names = {t.name for t in (await session.list_tools()).tools}
        assert {
            "time_geography",
            "stkde",
            "space_time_prism",
            "space_time_cube",
            "dynamic_exposure",
            "trajectory_quality",
            "get_result",
            "create_map",
            "update_map",
            "export_result",
        } <= names

        async def call(tool, **kwargs):
            reply = await session.call_tool(tool, kwargs)
            assert not reply.isError, reply.content
            assert reply.structuredContent
            return reply.structuredContent

        invalid = await session.call_tool(
            "register_dataset", {"filename": "../tracks.csv", "kind": "trajectory"}
        )
        assert invalid.isError
        gps = (
            await call(
                "register_dataset",
                filename="tracks.csv",
                kind="trajectory",
                time="dataTime",
                person="user_id",
                longitude="longitude",
                latitude="latitude",
                crs="EPSG:4326",
            )
        )["dataset_id"]
        env = (
            await call(
                "register_dataset", filename="hourly.geojson", kind="environment", hour="hour"
            )
        )["dataset_id"]
        roads = (await call("register_dataset", filename="roads.geojson", kind="geometry"))[
            "dataset_id"
        ]
        assert (await call("list_datasets"))["total"] == 3
        assert (await call("describe_dataset", dataset_id=gps))["roles"]["time"] == "dataTime"
        for method in ["trajectory_quality", "space_time_cube", "time_geography", "stkde"]:
            assert (await call(method, gps=gps))["method"] == method
        anchors = {
            "start": {"lng": -79.380, "lat": 43.65, "timestamp": "2025-01-01T10:00Z"},
            "end": {"lng": -79.379, "lat": 43.65, "timestamp": "2025-01-01T10:08Z"},
        }
        prism = await call("space_time_prism", roads=roads, options=anchors)
        assert prism["summary"]["prism"]["total_budget_sec"] == 480
        res = await call(
            "dynamic_exposure",
            gps=gps,
            environment=env,
            options={"indicator": "pm25_ug_m3", "threshold": 10},
        )
        assert res["summary"]["exposure"]["mean"] == 25
        assert "coordinates" not in json.dumps(res) and len(json.dumps(res)) < 8192
        key = res["run_id"]
        assert (await call("get_result", run_id=key, table="people", limit=1))["total"] == 2
        await call("save_preset", run_id=key, name="pm25")
        assert (await call("run_preset", name="pm25", inputs={"gps": gps, "environment": env}))[
            "summary"
        ] == res["summary"]
        comparison = await call(
            "compare_runs", run_id=key, variants=[{"max_gap_minutes": 10}, {"max_gap_minutes": 15}]
        )
        assert len(comparison["runs"]) == 2
        view = await call("create_map", run_id=key, layer="cubes", style={"color": "env_value"})
        update = {
            "map_id": view["map_id"],
            "revision": view["revision"],
            "style": {"palette": ["#008844", "#D00000"]},
        }
        assert (await call("update_map", **update))["revision"] == 2
        assert (await session.call_tool("update_map", update)).isError
        for fmt in ("csv", "geojson", "html", "png", "python"):
            artifact = await call("export_result", run_id=key, map_id=view["map_id"], format=fmt)
            assert (tmp_path / artifact["artifact"]).stat().st_size > 0
            if fmt == "csv":
                from pydantic import AnyUrl

                response = await session.read_resource(AnyUrl(artifact["uri"]))
                assert len(response.contents) == 1
        assert (await call("list_results", kind="maps"))["maps"][0]["revision"] == 2
        layered = await call("create_map", dataset_id=gps, append_to_map=view["map_id"], revision=2)
        assert layered["layers"] == 2
        preview = await session.call_tool("preview_map", {"map_id": view["map_id"]})
        assert not preview.isError and preview.content[0].type == "image"

    restricted = StdioServerParameters(
        command=sys.executable, args=["-m", "chronogeolab.server", "--workspace", str(tmp_path)]
    )
    async with stdio_client(restricted) as (read, write), ClientSession(read, write) as session:
        await session.initialize()
        assert not {"register_dataset", "export_result", "preview_map"} & {
            t.name for t in (await session.list_tools()).tools
        }
        assert (await session.call_tool("get_result", {"run_id": key, "table": "people"})).isError
        assert not (await session.call_tool("get_result", {"run_id": key})).isError
        assert not (await session.list_resource_templates()).resourceTemplates
        saved = await session.call_tool("list_results", {})
        assert key in {row["id"] for row in saved.structuredContent["runs"]}
        forbidden = await session.call_tool(
            "space_time_prism", {"options": {**anchors, "use_osm": True}}
        )
        assert forbidden.isError


def test_stdio(tmp_path):
    asyncio.run(exercise(tmp_path))
