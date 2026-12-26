from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

# ---------------------------------------------------------------------------
# Shared attribute mapping (field selector from frontend)
# ---------------------------------------------------------------------------

class AttributeMapping(BaseModel):
    model_config = ConfigDict(extra="ignore")
    time: str | None = None


# ---------------------------------------------------------------------------
# Per-tool options models
# ---------------------------------------------------------------------------

class BufferOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")
    bufferDistance: float = 100.0
    units: Literal["meters", "kilometers", "feet", "miles"] = "meters"
    dissolve: bool = False
    steps: int = 16


class UnionOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")
    preserveProperties: bool = False


class IntersectionOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")
    preserveProperties: bool = False


class TimeGeographyOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")
    visualizeStay: bool = False
    stayField: str = Field(
        default="", description="Stay label property. Leave empty for GPS detection."
    )
    stayDistanceThreshold: float = Field(
        default=100.0, gt=0, allow_inf_nan=False, description="GPS stay radius in metres."
    )
    includeLastStay: bool = False
    timeWindow: int = Field(
        default=900_000, gt=0, description="Maximum gap between consecutive fixes, in milliseconds."
    )
    minStayMinutes: float = Field(default=5, gt=0, allow_inf_nan=False)
    show2D: bool = False  # also emit the trajectory flattened onto the map plane (Z=0)
    userIdField: str = ""  # column splitting the data into per-user trajectories
    alignUserTime: bool = False  # shift each user's trajectory so all start on the same day


CellSizeDegrees = Annotated[float | None, Field(description="Legacy grid cell size in degrees.")]
CellSizeMeters = Annotated[
    float | None, Field(description="Cell size in metres. A positive value overrides cellSize.")
]
SliceDurationHours = Annotated[
    float | None, Field(description="Hours per slice. Supply a positive value for fixed_duration.")
]


class STKDEOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")
    densityMeasure: Literal["point_count", "time_weighted", "person_normalized"] = "point_count"
    singlePerson: bool = False
    maxGapMinutes: float = Field(default=15, gt=0, allow_inf_nan=False)
    spatialBandwidthMeters: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    spatialBandwidth: float | None = Field(
        default=None, ge=0, allow_inf_nan=False,
        description="Legacy bandwidth in degrees of latitude.",
    )
    temporalBandwidth: float | None = Field(
        default=None, ge=0, allow_inf_nan=False,
        description="Kernel bandwidth in seconds. Zero selects automatic.",
    )
    cellSize: CellSizeDegrees = None
    cellSizeMeters: CellSizeMeters = None
    nTimeSlices: int = Field(
        default=10, ge=0, description="Zero selects bandwidth-based resolution. Maximum 240 slices."
    )
    # How the time range is divided into slices (see app/tools/time_slicing.py)
    timeSliceMethod: Literal["equal_interval", "equal_count", "fixed_duration"] = "equal_interval"
    sliceDurationHours: SliceDurationHours = None
    sliceAnchor: str | None = None  # fixed_duration: ISO/epoch origin aligning slice boundaries
    userIdField: str = ""  # column identifying each user (required for alignUserTime)
    alignUserTime: bool = False  # measure time elapsed from each user's own first observation
    groundProjection: bool = Field(default=False, description="Also return a 2D spatial KDE layer.")
    showTrajectory: bool = False  # also emit the input points as a 3D space-time path


class SpaceTimeCubeOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")
    cubeMeasure: Literal[
        "point_count", "person_minutes", "unique_individuals", "dynamic_exposure"
    ] = "point_count"
    exposureThreshold: float | None = Field(default=None, allow_inf_nan=False)
    exposureUnit: str = Field(default="auto", max_length=40)
    maxMatchMeters: float = Field(default=2000, gt=0, allow_inf_nan=False)
    sampleStepSeconds: float = Field(default=60, ge=1, allow_inf_nan=False)
    sampleSpacingMeters: float = Field(default=100, ge=1, allow_inf_nan=False)
    singlePerson: bool = False
    trackIdField: str | None = None
    gapHandling: Literal["strict", "linear"] = "strict"
    maxGapMinutes: float = Field(default=15, gt=0, allow_inf_nan=False)
    observationStart: str | None = None
    observationEnd: str | None = None
    qualityPreview: bool = Field(default=False, description="Only compute trajectory quality.")
    cellSize: CellSizeDegrees = None
    cellSizeMeters: CellSizeMeters = None
    timeSlices: int = 10
    # How the time range is divided into slices (see app/tools/time_slicing.py)
    timeSliceMethod: Literal["equal_interval", "equal_count", "fixed_duration"] = "equal_interval"
    sliceDurationHours: SliceDurationHours = None
    sliceAnchor: str | None = None  # fixed_duration: ISO/epoch origin aligning slice boundaries
    envField: str | None = None  # pre-joined point property or dynamic environmental indicator
    userIdField: str | None = None  # column identifying each trajectory/user
    alignUserTime: bool = False  # measure time elapsed from each trajectory's own start
    groundProjection: bool = False  # also emit a flat Z=0 grid aggregated over time


class SpaceTimePrismOptions(BaseModel):
    model_config = ConfigDict(extra="allow")
    prismMode: Literal["network-hull"] = "network-hull"
    analysisMode: Literal["interactive"] = "interactive"
    prismAnalysisMode: Literal["interactive"] | None = None
    speedMode: Literal["walking", "cycling", "driving", "transit", "custom"] = "walking"
    roadSearch: Literal["full", "adaptive"] = "full"
    maxAnalysisAreaKm2: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    customSpeed: float = 5.0
    timeSlices: int = Field(default=15, ge=2, le=30)


# ---------------------------------------------------------------------------
# Tool metadata
# ---------------------------------------------------------------------------

class ToolMetadata(BaseModel):
    id: str
    name: str
    description: str
    version: str
    executionPolicy: str


# ---------------------------------------------------------------------------
# Request
# ---------------------------------------------------------------------------

class ExposureSamples(BaseModel):
    planId: str
    values: list[
        Annotated[float, Field(strict=True, allow_inf_nan=False)]
        | Literal["too_far", "invalid_value"]
        | None
    ] = Field(max_length=250_000)


class ExecuteRequest(BaseModel):
    data: dict[str, Any] = Field(
        default_factory=lambda: {"type": "FeatureCollection", "features": []}
    )
    options: dict[str, Any] = Field(default_factory=dict)
    attributes: dict[str, Any] = Field(default_factory=dict)
    sourceDatasetIds: list[str] = Field(default_factory=list)
    # Optional user-defined research area (GeoJSON Feature or FeatureCollection of
    # polygons). When present, every output is filtered to features intersecting it.
    researchArea: dict[str, Any] | None = None
    exposureSamples: ExposureSamples | None = None


# ---------------------------------------------------------------------------
# Response components
# ---------------------------------------------------------------------------

class ExecutionMetadata(BaseModel):
    executionTime: int
    featureCount: int
    timestamp: str


class RunSummary(BaseModel):
    inputCount: int
    outputCount: int
    bbox: list[float] | None


class RunMeta(BaseModel):
    toolName: str
    toolVersion: str
    runAt: int
    sourceDatasetIds: list[str]
    params: dict[str, Any]
    summary: RunSummary
    warnings: list[str]
    stkde: dict[str, Any] | None = Field(default=None, exclude_if=lambda v: v is None)
    trajectoryQuality: dict[str, Any] | None = Field(default=None, exclude_if=lambda v: v is None)
    exposurePlan: dict[str, Any] | None = Field(default=None, exclude_if=lambda v: v is None)
    dynamicExposure: dict[str, Any] | None = Field(default=None, exclude_if=lambda v: v is None)


# ---------------------------------------------------------------------------
# Top-level responses
# ---------------------------------------------------------------------------

class HealthResponse(BaseModel):
    status: str
    version: str


class ListToolsResponse(BaseModel):
    tools: list[ToolMetadata]


class ExecuteResponse(BaseModel):
    success: bool
    toolId: str
    outputs: list[dict[str, Any]] = Field(
        description="One WGS84 GeoJSON FeatureCollection per output layer."
    )
    metadata: ExecutionMetadata
    runMeta: RunMeta


class ErrorResponse(BaseModel):
    success: bool = False
    toolId: str | None = None
    error: str
    outputs: list[dict[str, Any]] = Field(default_factory=list)
    metadata: ExecutionMetadata | None = None
