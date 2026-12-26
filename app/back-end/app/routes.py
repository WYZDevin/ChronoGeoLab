import json
import time
from datetime import UTC, datetime
from queue import Empty, Queue
from threading import Event, Thread

from flask import Blueprint, Response, jsonify, request
from pydantic import ValidationError
from pyproj.exceptions import ProjError
from shapely.errors import ShapelyError

from . import __version__
from .models import (
    ErrorResponse,
    ExecuteRequest,
    ExecutionMetadata,
    HealthResponse,
    ListToolsResponse,
)
from .openapi import analysis_openapi
from .polygon_exposure import PolygonExposureRequest, polygon_exposure
from .tool_registry import registry
from .utils import build_response, filter_to_research_area, gdf_to_geojson, geojson_to_gdf

api = Blueprint("api", __name__, url_prefix="/api/v1")


@api.get("/openapi.json")
def openapi_spec() -> Response:
    return jsonify(analysis_openapi(request.base_url.rsplit("/", 1)[0]))


@api.route("/health", methods=["GET"])
def health() -> Response:
    return jsonify(HealthResponse(status="healthy", version=__version__).model_dump())


@api.route("/tools", methods=["GET"])
def list_tools() -> Response:
    tools = [t.metadata() for t in registry.all_tools()]
    return jsonify(ListToolsResponse(tools=tools).model_dump())


@api.post("/exposure/polygons")
def estimate_polygons() -> Response | tuple[Response, int]:
    try:
        req = PolygonExposureRequest.model_validate(request.get_json(silent=True))
    except ValidationError as exc:
        error = exc.errors(include_input=False)[0]
        field = ".".join(map(str, error["loc"])) or "request"
        return jsonify(ErrorResponse(error=f"{field}: {error['msg']}").model_dump()), 422
    try:
        return jsonify(polygon_exposure(req).model_dump())
    except ValueError as exc:
        return jsonify(ErrorResponse(error=str(exc)).model_dump()), 400
    except (KeyError, TypeError, IndexError, OverflowError, ShapelyError, ProjError, RuntimeError):
        message = "Check the WGS84 geometry, indicator values and track times."
        return jsonify(ErrorResponse(error=message).model_dump()), 400


@api.route("/tools/<tool_id>/execute", methods=["POST"])
def execute_tool(tool_id: str) -> Response | tuple[Response, int]:
    tool = registry.get(tool_id)
    if tool is None:
        return jsonify(ErrorResponse(error=f"Unknown tool: {tool_id}").model_dump()), 404

    try:
        req = ExecuteRequest.model_validate(request.get_json(silent=True) or {})
    except ValidationError as exc:
        return jsonify(ErrorResponse(error=str(exc)).model_dump()), 422

    if (tool_id == "space-time-prism" and req.options.get("roadSearch") == "adaptive"
            and request.accept_mimetypes.best == "application/x-ndjson"):
        return Response(
            _road_stream(tool, req), mimetype="application/x-ndjson",
            headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
        )
    response = _execute(tool, req)
    return jsonify(response.model_dump()), 200 if response.success else 400


def _road_stream(tool, req):
    """One response, with no job IDs, polling endpoint or server-side job store."""
    queue = Queue()
    closed = Event()

    def progress(event):
        if closed.is_set():
            raise InterruptedError("Road search cancelled.")
        queue.put({"progress": event})

    def run():
        try:
            queue.put(_execute(tool, req, progress))
        except Exception as exc:
            queue.put(ErrorResponse(toolId=tool.id, error=str(exc)))

    Thread(target=run, daemon=True).start()
    try:
        while True:
            try:
                message = queue.get(timeout=10)
            except Empty:
                yield "\n"  # Keep slow connections live while waiting for Overpass.
                continue
            if isinstance(message, dict):
                yield json.dumps(message) + "\n"
            else:
                yield message.model_dump_json() + "\n"
                break
    finally:
        closed.set()


def _execute(tool, req, progress=None):
    start = time.time()
    try:
        gdf = geojson_to_gdf(req.data)
        exec_options = req.options
        if progress is not None:
            exec_options = {**exec_options, "_roadProgress": progress}
        if req.researchArea:
            # Hand the area to tools that can pre-clip heavy work (e.g. the road
            # network prism clips its OSM download extent to it). Kept under a
            # private key out of req.options so it isn't echoed in runMeta.params.
            exec_options = {**exec_options, "_researchArea": req.researchArea}
        if req.exposureSamples is not None:
            exec_options = {**exec_options, "_exposureSamples": req.exposureSamples}
        result_gdfs = tool.execute(gdf, exec_options, req.attributes)
        if req.researchArea:
            result_gdfs = [filter_to_research_area(r, req.researchArea) for r in result_gdfs]
        outputs = [gdf_to_geojson(r) for r in result_gdfs]
        warnings = [w for r in result_gdfs for w in r.attrs.get("warnings", [])]
    except Exception as exc:
        return ErrorResponse(
            toolId=tool.id,
            error=str(exc),
            metadata=ExecutionMetadata(
                executionTime=int((time.time() - start) * 1000),
                featureCount=0,
                timestamp=datetime.now(UTC).isoformat(),
            ),
        )

    return build_response(
        tool=tool,
        outputs=outputs,
        input_count=len(req.data.get("features", [])),
        options=req.options,
        source_dataset_ids=req.sourceDatasetIds,
        start_time=start,
        warnings=warnings or None,
        stkde=result_gdfs[0].attrs.get("stkde") if result_gdfs else None,
        trajectory_quality=result_gdfs[0].attrs.get("trajectoryQuality") if result_gdfs else None,
        exposure_plan=result_gdfs[0].attrs.get("exposurePlan") if result_gdfs else None,
        dynamic_exposure=result_gdfs[0].attrs.get("dynamicExposure") if result_gdfs else None,
    )
