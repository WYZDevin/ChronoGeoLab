from typing import Any

import geopandas as gpd

from app.models import SpaceTimePrismOptions

from ..base import BaseTool
from .interactive import execute_anchor_prism
from .timing import timed


class SpaceTimePrismTool(BaseTool):
    @property
    def id(self) -> str:
        return "space-time-prism"

    @property
    def name(self) -> str:
        return "Space-Time Prism"

    @property
    def description(self) -> str:
        return (
            "Compute reachable directed road segments and endpoint time windows "
            "for the Network + Hull space-time prism."
        )

    @property
    def execution_policy(self) -> str:
        return "backend_only"

    def execute(
        self,
        gdf: gpd.GeoDataFrame,
        options: dict[str, Any],
        attributes: dict[str, Any],
    ) -> list[gpd.GeoDataFrame]:
        opts = SpaceTimePrismOptions.model_validate(options).model_dump(exclude_none=True)
        a, b = opts.get("_anchorA"), opts.get("_anchorB")
        if not isinstance(a, dict) or not isinstance(b, dict):
            raise ValueError(
                "Network + Hull requires two explicit timed anchors (_anchorA and _anchorB)."
            )
        with timed("space-time-prism: Network + Hull"):
            return execute_anchor_prism(a, b, opts, gdf, attributes.get("time"))
