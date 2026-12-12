"""Narrow wire contract for M2. No dataset values or engine-internal options."""

from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


Alias = Annotated[str, Field(pattern=r"^f[1-9][0-9]{0,2}$")]
OptionalAlias = Annotated[str, Field(pattern=r"^(f[1-9][0-9]{0,2})?$")]
PRISM = "space-time-prism"
ToolId = Literal["time-geography", "stkde", "space-time-cube", "space-time-prism"]
DATA_TOOLS = ("time-geography", "stkde", "space-time-cube")
TOOLS = (*DATA_TOOLS, PRISM)


class Column(Strict):
    ref: Alias
    role: Literal["time", "trajectory_id", "stay_label", "other"]
    kind: Literal["datetime", "number", "category", "unknown"]


class Dataset(Strict):
    ref: Literal["d1"]
    fields: list[Column] = Field(min_length=1, max_length=128)

    @model_validator(mode="after")
    def unique(self) -> Self:
        if len({c.ref for c in self.fields}) != len(self.fields):
            raise ValueError("Duplicate field")
        return self


class DisplayOptions(Strict):
    showAxes: bool = True
    timeBreaks: Literal["auto", "1h", "4h", "12h", "24h"] = "auto"
    userIdField: OptionalAlias = ""
    alignUserTime: bool = False


class Options(DisplayOptions):
    show2D: bool = False
    visualizeStay: bool = False
    stayField: OptionalAlias = ""
    stayDistanceThreshold: float = Field(default=100, ge=1)
    includeLastStay: bool = False
    timeWindow: float = Field(default=0.25, ge=0.01, le=8760)
    minStayMinutes: float = Field(default=5, ge=1, le=525600)


class GridOptions(DisplayOptions):
    cellSizeMeters: float = Field(default=0, ge=0, le=100_000)
    timeSlices: int = Field(default=10, ge=1, le=240)
    timeSliceMethod: Literal["equal_interval", "equal_count", "fixed_duration"] = "equal_interval"
    sliceDurationHours: float = Field(default=24, ge=0.01, le=8760)
    groundProjection: bool = False


class CubeOptions(GridOptions):
    cubeMeasure: Literal[
        "point_count", "person_minutes", "unique_individuals", "dynamic_exposure"
    ] = "point_count"
    gapHandling: Literal["strict", "linear"] = "strict"
    maxGapMinutes: float = Field(default=15, gt=0)
    exposureThreshold: float | None = None
    maxMatchMeters: float = Field(default=2000, gt=0)


class PrismPlanOptions(Strict):
    speedMode: Literal["walking", "cycling", "transit", "driving", "custom"] = "walking"
    customSpeed: float = Field(default=5, ge=1, le=120, description="Custom speed in km/h.")
    timeSlices: int = Field(default=15, ge=2, le=30)
    minActivityMinutes: float = Field(default=0, ge=0, le=120)
    speedAdjustment: Literal["off", "auto", "manual"] = "off"
    speedFactor: float = Field(default=0.7, ge=0.25, le=1.5)


class Attributes(Strict):
    time: OptionalAlias


class AnalysisAction(Strict):
    name: Literal["run_tool"]
    datasetRef: Literal["d1"]
    attributes: Attributes


def check_refs(action: "Action | GridAction | CubeAction", dataset: Dataset) -> None:
    refs = [action.attributes.time, action.options.userIdField]
    if isinstance(action, Action):
        refs.append(action.options.stayField)
    bound = [r for r in refs if r]
    if len(set(bound)) != len(bound) or not set(bound) <= {c.ref for c in dataset.fields}:
        raise ValueError("Invalid field reference")
    if action.options.alignUserTime and not action.options.userIdField:
        raise ValueError("Time alignment requires a grouping field")


class Action(AnalysisAction):
    toolId: Literal["time-geography"]
    options: Options


class GridAction(AnalysisAction):
    toolId: Literal["stkde"]
    options: GridOptions


class CubeAction(AnalysisAction):
    toolId: Literal["space-time-cube"]
    options: CubeOptions


class PrismAction(Strict):
    name: Literal["run_tool"]
    toolId: Literal["space-time-prism"]
    options: PrismPlanOptions


class PlanRequest(Strict):
    version: Literal[1]
    requestId: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    question: str = Field(min_length=1, max_length=2000)
    availableTools: list[ToolId] = Field(min_length=1, max_length=len(TOOLS))
    datasets: list[Dataset] = Field(max_length=1)
    previous: Annotated[
        Action | GridAction | CubeAction | PrismAction, Field(discriminator="toolId")
    ] | None = None

    @model_validator(mode="after")
    def valid_context(self) -> Self:
        if not self.question.strip():
            raise ValueError("Empty question")
        if len(set(self.availableTools)) != len(self.availableTools):
            raise ValueError("Duplicate available tool")
        if not self.datasets and self.availableTools != [PRISM]:
            raise ValueError("These tools require a dataset")
        if self.previous:
            if self.previous.toolId not in self.availableTools:
                raise ValueError("Previous tool is unavailable")
            if not isinstance(self.previous, PrismAction):
                check_refs(self.previous, self.datasets[0])
                if not self.previous.attributes.time:
                    raise ValueError("Missing time")
        return self


class Proposal(Strict):
    """Only explicitly provided fields override a previous confirmed run."""

    kind: Literal["plan", "clarify", "unsupported"]
    message: str = Field(default="", max_length=500)


class TrajectoryProposal(Proposal):
    changes: Options | None = None


class GridProposal(Proposal):
    changes: GridOptions | None = None


class CubeProposal(Proposal):
    changes: CubeOptions | None = None


class PrismProposal(Proposal):
    changes: PrismPlanOptions | None = None


def resolve_proposal(req: PlanRequest, raw: object, tool_id: ToolId = "time-geography") -> dict:
    if tool_id not in req.availableTools:
        raise ValueError("Tool is not available")
    trajectory = tool_id == "time-geography"
    proposal_types = {
        "time-geography": TrajectoryProposal,
        "space-time-cube": CubeProposal,
        PRISM: PrismProposal,
    }
    proposal_type = proposal_types.get(tool_id, GridProposal)
    proposal = proposal_type.model_validate(raw)
    if proposal.kind != "plan":
        if proposal.changes is not None or not proposal.message.strip():
            raise ValueError("Expected a clarification or explanation")
        return {"kind": proposal.kind, "message": proposal.message}

    if "changes" in proposal.model_fields_set and proposal.changes is None:
        raise ValueError("Invalid plan")
    previous = req.previous if req.previous and req.previous.toolId == tool_id else None
    changes = (
        proposal.changes.model_dump(exclude_unset=True) if proposal.changes is not None else {}
    )
    if tool_id == PRISM:
        options = previous.options.model_dump() if previous else {}
        action = PrismAction(
            name="run_tool", toolId=PRISM, options=PrismPlanOptions(**(options | changes)),
        )
        return {"kind": "plan", "action": action.model_dump()}
    dataset = req.datasets[0]

    def unique(role: str) -> str:
        matching = [f.ref for f in dataset.fields if f.role == role]
        return matching[0] if len(matching) == 1 else ""

    options = (
        previous.options.model_dump() if previous else {"userIdField": unique("trajectory_id")}
    )
    if changes.get("userIdField") == "" and "alignUserTime" not in changes:
        changes["alignUserTime"] = False
    stay_options = {
        "minStayMinutes", "stayField", "timeWindow", "stayDistanceThreshold", "includeLastStay"
    }
    if trajectory and "visualizeStay" not in changes and stay_options & changes.keys():
        changes["visualizeStay"] = True
    # Time is bound locally or by an unambiguous role, never guessed from column order.
    time = (
        req.previous.attributes.time if isinstance(req.previous, AnalysisAction) else unique("time")
    )
    models = {"time-geography": Action, "space-time-cube": CubeAction}
    action_model = models.get(tool_id, GridAction)
    combined = options | changes
    if tool_id == "space-time-cube" and combined.get("cubeMeasure", "point_count") != "point_count":
        combined["alignUserTime"] = False
    action = action_model.model_validate({
        "name": "run_tool",
        "toolId": tool_id,
        "datasetRef": "d1",
        "attributes": {"time": time},
        "options": combined,
    })
    check_refs(action, dataset)
    return {"kind": "plan", "action": action.model_dump()}
