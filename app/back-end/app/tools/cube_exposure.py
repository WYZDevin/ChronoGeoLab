"""Time integration for environmental samples matched locally in the browser."""

import hashlib
import json
import math
from collections.abc import Iterable
from dataclasses import dataclass

from app.models import SpaceTimeCubeOptions

from .cube_intervals import Segment

MAX_SAMPLES = 250_000
type Reading = float | str | None


def sample_segments(parts: Iterable[Segment], opts: SpaceTimeCubeOptions) -> list[Segment]:
    """Split at actual UTC hours before sampling. No display grid enters this step."""
    samples = []
    for part in parts:
        start = part.start
        while start < part.end:
            end = min(part.end, (math.floor(start / 3600) + 1) * 3600)
            x, y = part.at(start)
            x1, y1 = part.at(end)
            meters = 111_195 * math.hypot((x1 - x) * math.cos(math.radians((y + y1) / 2)), y1 - y)
            count = max(
                1,
                math.ceil((end - start) / opts.sampleStepSeconds),
                math.ceil(meters / opts.sampleSpacingMeters),
            )
            if len(samples) + count > MAX_SAMPLES:
                raise ValueError(
                    "Over 250,000 samples. Increase sampling steps or shorten the window."
                )
            left = start
            for i in range(1, count + 1):
                right = end if i == count else start + (end - start) * i / count
                samples.append(part.clip(left, right))
                left = right
            start = end
    if not samples:
        raise ValueError("No reconstructed time for exposure. Check gaps, window and study area.")
    return samples


def plan_id(parts: list[Segment], opts: SpaceTimeCubeOptions) -> str:
    # Bind returned values to the ordered paths and sampling settings. Omit
    # the display grid and threshold, which do not affect the sample locations.
    digest = hashlib.sha256()
    digest.update(json.dumps(["v1", opts.envField, opts.maxMatchMeters]).encode())
    for part in parts:
        digest.update(json.dumps([part.person, part.start, part.end, part.a, part.b]).encode())
    return digest.hexdigest()


def sampling_plan(parts: list[Segment], opts: SpaceTimeCubeOptions) -> dict:
    samples = []
    for part in parts:
        mid = (part.start + part.end) / 2
        samples.append([*part.at(mid), mid])
    return {
        "planId": plan_id(parts, opts),
        "points": samples,
        "maxMatchMeters": opts.maxMatchMeters,
    }


def indicator_unit(opts: SpaceTimeCubeOptions) -> str:
    unit = opts.exposureUnit.strip()
    if unit and unit.lower() != "auto":
        return unit
    name = opts.envField.lower()
    for suffix, unit in [
        ("_ug_m3", "µg/m³"),
        ("_mg_m3", "mg/m³"),
        ("_db", "dB"),
        ("_dba", "dBA"),
        ("_ppm", "ppm"),
        ("_ppb", "ppb"),
        ("temperature_c", "°C"),
        ("_celsius", "°C"),
    ]:
        if name.endswith(suffix):
            return unit
    return "units"


@dataclass(frozen=True)
class Indicator:
    name: str
    unit: str
    threshold: float | None

    @property
    def sound(self) -> bool:
        return self.unit.lower() in {"db", "dba", "db(a)"}


@dataclass
class Exposure:
    matched: float = 0
    weighted: float = 0
    above: float = 0
    missing_time: float = 0
    invalid: float = 0
    too_far: float = 0

    def add(self, value: Reading, seconds: float, indicator: Indicator) -> None:
        if value is None:
            self.missing_time += seconds
        elif value == "too_far":
            self.too_far += seconds
        elif value == "invalid_value":
            self.invalid += seconds
        else:
            self.matched += seconds
            self.weighted += seconds * (10 ** (value / 10) if indicator.sound else value)
            if indicator.threshold is not None and value > indicator.threshold:
                self.above += seconds

    def merge(self, other: "Exposure") -> None:
        self.matched += other.matched
        self.weighted += other.weighted
        self.above += other.above
        self.missing_time += other.missing_time
        self.invalid += other.invalid
        self.too_far += other.too_far

    def metrics(self, indicator: Indicator) -> dict:
        duration = self.matched + self.missing_time + self.too_far + self.invalid
        mean = self.weighted / self.matched if self.matched else None
        if mean is not None and (not math.isfinite(mean) or (indicator.sound and mean <= 0)):
            raise ValueError(
                "Exposure is outside numeric range. Check units and missing-value codes."
            )
        return {
            "durationSeconds": duration,
            "matchedSeconds": self.matched,
            "coverage": self.matched / duration if duration else None,
            "mean": 10 * math.log10(mean) if mean is not None and indicator.sound else mean,
            "integral": self.weighted / 3600 if self.matched and not indicator.sound else None,
            "aboveThresholdSeconds": self.above
            if self.matched and indicator.threshold is not None
            else None,
            "missingTimeSeconds": self.missing_time,
            "invalidValueSeconds": self.invalid,
            "tooFarSeconds": self.too_far,
        }

    def summary(self, indicator: Indicator, planned: float | None) -> dict:
        return {
            **self.metrics(indicator),
            "plannedSeconds": planned,
            "matchedShareOfPlan": self.matched / planned if planned else None,
        }

    def cell_properties(self, indicator: Indicator) -> dict:
        m = self.metrics(indicator)
        above = m["aboveThresholdSeconds"]
        return {
            "env_field": indicator.name,
            "env_unit": indicator.unit,
            "env_value": m["mean"],
            "exposure_integral": m["integral"],
            "matched_minutes": self.matched / 60,
            "exposure_coverage": m["coverage"],
            "exposure_threshold": indicator.threshold,
            "above_threshold_minutes": above / 60 if above is not None else None,
        }


def exposure_report(
    people: dict[str, Exposure],
    indicator: Indicator,
    opts: SpaceTimeCubeOptions,
    count: int,
    quality: dict,
) -> dict:
    pooled = Exposure()
    rows = []
    for row in quality["people"]:
        person = row["person"]
        exposure = people[person]
        pooled.merge(exposure)
        rows.append({"person": person, **exposure.summary(indicator, row["plannedSeconds"])})
    return {
        "indicator": indicator.name,
        "unit": indicator.unit,
        "threshold": indicator.threshold,
        "averaging": "energy" if indicator.sound else "time",
        "sampleCount": count,
        "gapHandling": opts.gapHandling,
        "maxGapMinutes": opts.maxGapMinutes,
        "observationStart": opts.observationStart or None,
        "observationEnd": opts.observationEnd or None,
        "maxMatchMeters": opts.maxMatchMeters,
        "sampleStepSeconds": opts.sampleStepSeconds,
        "sampleSpacingMeters": opts.sampleSpacingMeters,
        "total": pooled.summary(indicator, quality["total"]["plannedSeconds"]),
        "people": rows,
    }


# Diverging blue→red ramp; matches the frontend EXPOSURE_COLOR_RANGE so the
# trajectory line and the cubes read on the same exposure scale.
_EXPOSURE_RAMP = [
    (33, 102, 172),
    (67, 147, 195),
    (146, 197, 222),
    (253, 219, 199),
    (244, 165, 130),
    (214, 96, 77),
    (178, 24, 43),
]


def exposure_color_rgba(value: float | None, lo: float, hi: float, alpha: int = 235) -> list[int]:
    """Map an exposure value in [lo, hi] to an [r, g, b, a] colour on the ramp."""
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return [150, 150, 150, alpha]
    if hi <= lo:
        r, g, b = _EXPOSURE_RAMP[-1]
        return [r, g, b, alpha]
    t = max(0.0, min(1.0, (value - lo) / (hi - lo)))
    n = len(_EXPOSURE_RAMP) - 1
    pos = t * n
    i0 = int(pos)
    if i0 >= n:
        r, g, b = _EXPOSURE_RAMP[-1]
        return [r, g, b, alpha]
    frac = pos - i0
    c0, c1 = _EXPOSURE_RAMP[i0], _EXPOSURE_RAMP[i0 + 1]
    return [int(round(c0[k] + (c1[k] - c0[k]) * frac)) for k in range(3)] + [alpha]
