"""Machine-readable contracts for the public analysis operations."""

from typing import Annotated, Any, Literal, NotRequired, Required, TypedDict

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from . import __version__
from .models import (
    ErrorResponse,
    ExecuteResponse,
    ExposureSamples,
    SpaceTimeCubeOptions,
    STKDEOptions,
    TimeGeographyOptions,
)
from .tool_registry import registry


class PointGeometry(TypedDict):
    type: Literal["Point"]
    coordinates: Annotated[
        list[float],
        Field(
            min_length=2,
            max_length=3,
            description="WGS84 [longitude, latitude, optional altitude].",
        ),
    ]


class PointFeature(TypedDict):
    type: Literal["Feature"]
    geometry: PointGeometry
    properties: dict[str, Any]


class PointCollection(BaseModel):
    type: Literal["FeatureCollection"]
    features: list[PointFeature]


class TimedPointCollection(PointCollection):
    features: list[PointFeature] = Field(min_length=1)


class TimeAttribute(TypedDict):
    time: Annotated[str, Field(min_length=1, description="Point property containing timestamps.")]


class AnalysisInput(TypedDict, total=False):
    sourceDatasetIds: list[str]
    researchArea: Annotated[
        dict[str, Any],
        Field(description="WGS84 polygon or multipolygon Feature, or a FeatureCollection of them."),
    ]


class TimedPointInput(AnalysisInput):
    data: TimedPointCollection
    attributes: TimeAttribute


class TrajectoryInput(TimedPointInput, total=False):
    options: TimeGeographyOptions


class DensityInput(TimedPointInput, total=False):
    options: STKDEOptions


class CubeInput(TimedPointInput, total=False):
    options: SpaceTimeCubeOptions
    exposureSamples: ExposureSamples


class TimedAnchor(TypedDict):
    lng: Annotated[float, Field(ge=-180, le=180)]
    lat: Annotated[float, Field(ge=-90, le=90)]
    timestamp: Annotated[str | int, Field(description="ISO date-time or Unix milliseconds.")]
    alt: NotRequired[float]
    label: NotRequired[str]


class PrismOptions(TypedDict, total=False):
    """Two timed anchors on a directed WGS84 road network."""

    __pydantic_config__ = ConfigDict(extra="forbid")

    prismMode: Literal["network-hull"]
    analysisMode: Literal["interactive"]
    _anchorA: Required[TimedAnchor]
    _anchorB: Required[TimedAnchor]
    speedMode: Literal["walking", "cycling", "transit", "driving", "custom"]
    customSpeed: Annotated[float, Field(description="Speed in km/h for custom travel mode.")]
    timeSlices: Annotated[int, Field(ge=2, le=30, description="Number of sampled times.")]
    minActivityMinutes: float
    maxAnalysisAreaKm2: float
    speedAdjustment: Literal["off", "auto", "manual"]
    speedFactor: float
    roadNetworkData: Annotated[
        dict[str, Any], Field(description="WGS84 GeoJSON FeatureCollection of road lines.")
    ]


class PrismInput(AnalysisInput, total=False):
    """Select two anchors at most 120 minutes apart. Supply roadNetworkData or use
    OpenStreetMap. Optional trajectory points support automatic speed calibration.
    """

    data: PointCollection
    attributes: TimeAttribute
    options: Required[PrismOptions]


ANALYSIS_INPUTS = {
    "time-geography": TrajectoryInput,
    "stkde": DensityInput,
    "space-time-cube": CubeInput,
    "space-time-prism": PrismInput,
}


def analysis_openapi(server_url: str) -> dict:
    models = {**ANALYSIS_INPUTS, "success": ExecuteResponse, "error": ErrorResponse}
    references, definitions = TypeAdapter.json_schemas(
        [(key, "validation", TypeAdapter(model)) for key, model in models.items()],
        ref_template="#/components/schemas/{model}",
    )

    def content(key: str) -> dict:
        return {"application/json": {"schema": references[key, "validation"]}}

    responses = {
        "200": {
            "description": "Output GeoJSON layers, run summary and warnings.",
            "content": content("success"),
        },
        "400": {"description": "Invalid analysis inputs or options.", "content": content("error")},
        "422": {"description": "Invalid request body.", "content": content("error")},
    }
    paths = {}
    for tool in registry.all_tools():
        if tool.id not in ANALYSIS_INPUTS:
            continue
        paths[f"/tools/{tool.id}/execute"] = {
            "post": {
                "operationId": "run_" + tool.id.replace("-", "_"),
                "summary": tool.name,
                "description": tool.description,
                "requestBody": {"required": True, "content": content(tool.id)},
                "responses": responses,
            }
        }
    return {
        "openapi": "3.1.0",
        "info": {"title": "ChronoGeoLab Analysis", "version": __version__},
        "servers": [{"url": server_url}],
        "paths": paths,
        "components": {"schemas": definitions["$defs"]},
    }
