"""Time and speed conventions shared by prism inputs and results."""

import math
from typing import Any

import pandas as pd

SPEED_PRESETS = {
    "walking": 5,
    "cycling": 15,
    "transit": 30,
    "driving": 60,
}
MAX_PRISM_DURATION_SECONDS = 120 * 60


def _validate_prism_duration(duration_seconds: float) -> None:
    if not math.isfinite(duration_seconds):
        raise ValueError("The prism time budget must be finite.")
    if duration_seconds > MAX_PRISM_DURATION_SECONDS:
        raise ValueError(
            f"The prism time window exceeds the {MAX_PRISM_DURATION_SECONDS // 60}-minute limit. "
            "Choose anchors closer in time."
        )


def _parse_epoch_ms(value: Any) -> int | None:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    parsed = pd.to_datetime(value, errors="coerce")
    if pd.isna(parsed):
        return None
    return int(parsed.value // 10**6)


def _anchor_label(anchor: dict, fallback: str) -> str:
    label = anchor.get("label")
    return str(label) if label else fallback
