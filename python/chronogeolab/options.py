"""Strict Python and MCP options. Translate names and units only here."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class Options(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)

    def wire(self):
        return {to_camel(k): v for k, v in self.model_dump(exclude_none=True).items()}


class Trajectory(Options):
    visualize_stay: bool = False
    stay_field: str = ""
    stay_distance_threshold: float = Field(100, gt=0)
    include_last_stay: bool = False
    time_window_minutes: float = Field(15, gt=0)
    min_stay_minutes: float = Field(5, gt=0)
    show_2d: bool = False
    align_user_time: bool = False

    def wire(self):
        result = super().wire()
        result["timeWindow"] = round(result.pop("timeWindowMinutes") * 60000)
        return result


class Grid(Options):
    cell_size_m: float = Field(0, ge=0)
    time_slices: int = Field(10, ge=1, le=1000)
    time_slice_method: Literal["equal_interval", "equal_count", "fixed_duration"] = "equal_interval"
    slice_duration_hours: float | None = Field(None, gt=0)
    slice_anchor: str | None = None
    ground_projection: bool = False
    align_user_time: bool = False

    def wire(self):
        result = super().wire()
        result["cellSizeMeters"] = result.pop("cellSizeM")
        if self.time_slice_method == "fixed_duration" and not self.slice_duration_hours:
            raise ValueError("Fixed duration needs slice_duration_hours.")
        return result


class Density(Grid):
    spatial_bandwidth: float | None = Field(None, gt=0)
    temporal_bandwidth: float | None = Field(None, gt=0)
    show_trajectory: bool = False

    def wire(self):
        result = super().wire()
        result["nTimeSlices"] = result.pop("timeSlices")
        return result


class Cube(Grid):
    measure: Literal["point_count", "person_minutes", "unique_individuals"] = "point_count"
    track_id_field: str | None = None
    single_person: bool = False
    gap_handling: Literal["strict", "linear"] = "strict"
    max_gap_minutes: float = Field(15, gt=0)
    observation_start: str | None = None
    observation_end: str | None = None

    def wire(self):
        result = super().wire()
        result["cubeMeasure"] = result.pop("measure")
        return result


class Exposure(Cube):
    measure: Literal["dynamic_exposure"] = "dynamic_exposure"
    indicator: str = Field(min_length=1)
    unit: str = Field("auto", max_length=40)
    threshold: float | None = None
    max_match_meters: float = Field(2000, gt=0)
    sample_step_seconds: float = Field(60, ge=1)
    sample_spacing_meters: float = Field(100, ge=1)

    def wire(self):
        result = super().wire()
        result["envField"] = result.pop("indicator")
        result["exposureUnit"] = result.pop("unit")
        result["exposureThreshold"] = result.pop("threshold", None)
        return result


class Anchor(Options):
    lng: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)
    timestamp: str | int
    label: str | None = Field(None, max_length=120)


class Prism(Options):
    start: Anchor
    end: Anchor
    speed_mode: Literal["walking", "cycling", "transit", "driving", "custom"] = "walking"
    custom_speed: float = Field(5, ge=1, le=120)
    time_slices: int = Field(15, ge=2, le=30)
    min_activity_minutes: float = Field(0, ge=0)
    speed_adjustment: Literal["off", "auto", "manual"] = "off"
    speed_factor: float = Field(1, ge=0.25, le=1.5)
    use_osm: bool = False

    def wire(self):
        result = super().wire()
        result["_anchorA"] = result.pop("start")
        result["_anchorB"] = result.pop("end")
        result.pop("useOsm")
        result["prismMode"] = "network-hull"
        return result


class Quality(Cube):
    measure: Literal["person_minutes"] = "person_minutes"

    def wire(self):
        return {**super().wire(), "qualityPreview": True}


METHODS = {
    "time_geography": ("time-geography", Trajectory),
    "stkde": ("stkde", Density),
    "space_time_cube": ("space-time-cube", Cube),
    "dynamic_exposure": ("space-time-cube", Exposure),
    "trajectory_quality": ("space-time-cube", Quality),
    "space_time_prism": ("space-time-prism", Prism),
}
