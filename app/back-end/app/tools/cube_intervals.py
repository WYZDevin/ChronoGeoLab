"""Construct disjoint per-person intervals for the Cube preview and map."""

from collections import defaultdict
from dataclasses import dataclass
from itertools import groupby, pairwise
from math import isfinite

import geopandas as gpd
import pandas as pd

from app.models import SpaceTimeCubeOptions

type XY = tuple[float, float]


@dataclass(frozen=True)
class Segment:
    person: str
    start: float
    end: float
    a: XY
    b: XY

    def at(self, time: float) -> XY:
        u = (time - self.start) / (self.end - self.start)
        return (self.a[0] + u * (self.b[0] - self.a[0]), self.a[1] + u * (self.b[1] - self.a[1]))

    def clip(self, start: float, end: float) -> "Segment":
        return Segment(self.person, start, end, self.at(start), self.at(end))


@dataclass
class Presence:
    fixes: list[tuple[str, float, XY]]
    segments: list[Segment]
    quality: dict
    warnings: list[str]
    window: tuple[float, float] | None


def _window(opts: SpaceTimeCubeOptions) -> tuple[float, float] | None:
    if not opts.observationStart and not opts.observationEnd:
        return None
    if not opts.observationStart or not opts.observationEnd:
        raise ValueError("Provide both observation start and end, or leave both empty.")
    start = pd.to_datetime(opts.observationStart, utc=True, errors="coerce")
    end = pd.to_datetime(opts.observationEnd, utc=True, errors="coerce")
    if pd.isna(start) or pd.isna(end) or end <= start:
        raise ValueError("Observation end must be later than observation start.")
    return start.timestamp(), end.timestamp()


def _ids(pts: gpd.GeoDataFrame, field: str | None, fallback: str) -> list[str]:
    if not field:
        return [fallback] * len(pts)
    if field not in pts:
        raise ValueError(f"ID field '{field}' was not found.")
    values = pts[field].astype("string").str.strip()
    if values.isna().any() or values.eq("").any():
        raise ValueError(f"Missing IDs in '{field}'. Complete the IDs before estimating time.")
    return values.tolist()


def _add_period(periods: list, start: float, end: float, reason: str) -> None:
    # Coalesce adjacent periods of the same kind for a compact UTC timeline.
    if periods and periods[-1]["status"] == reason and periods[-1]["end"] == start:
        periods[-1]["end"] = end
    else:
        periods.append({"start": start, "end": end, "status": reason})


def _person(
    person: str,
    tracks: dict,
    window: tuple[float, float] | None,
    opts: SpaceTimeCubeOptions,
    fixes: list,
    segments: list,
) -> dict:
    # Each pair is evaluated at its original duration before clipping. Gaps
    # from one device must not overwrite valid observations from another.
    edges = []
    stamps = []
    duplicate = conflict = invalid = invalid_time = reordered = 0
    for records in tracks.values():
        valid = [(t, xy) for t, xy in records if t is not None]
        invalid_time += len(records) - len(valid)
        reordered += sum(b[0] < a[0] for a, b in pairwise(valid))
        nodes = []
        for t, group in groupby(sorted(valid, key=lambda r: r[0]), lambda r: r[0]):
            locations = [xy for _, xy in group]
            positions = {xy for xy in locations if xy is not None}
            invalid += locations.count(None)
            duplicate += len(locations) - locations.count(None) - len(positions)
            conflict += int(len(positions) > 1)
            if positions:
                stamps.append(t)
            if not window or window[0] <= t < window[1]:
                fixes.extend((person, t, xy) for xy in locations if xy is not None)
            xy = next(iter(positions)) if len(positions) == 1 and None not in locations else None
            nodes.append((t, xy))
        # A row with no usable time cannot be placed safely on this track.
        if len(valid) != len(records):
            continue
        for (start, a), (end, b) in pairwise(nodes):
            if a is not None and b is not None:
                edges.append(Segment(person, start, end, a, b))

    first, last = min(stamps, default=0), max(stamps, default=0)
    start, end = window or (first, last)
    span = max(0, min(last, end) - max(first, start))
    limits = sorted({5, 15, 30, opts.maxGapMinutes})
    scenarios = {m: {"minutes": m, "seconds": 0.0, "excludedIntervals": 0} for m in limits}
    events = defaultdict(list)
    events[start], events[end] = [], []
    for t in (first, last):
        if start < t < end:
            events[t] = []
    longest = 0
    for i, edge in enumerate(edges):
        lo, hi = max(start, edge.start), min(end, edge.end)
        if lo >= hi:
            continue
        events[lo].append((i, True))
        events[hi].append((i, False))
        dt = edge.end - edge.start
        longest = max(longest, dt)
        for m in limits:
            if dt > 60 * m:
                scenarios[m]["excludedIntervals"] += 1

    active = {}
    timeline = []
    seconds = defaultdict(float)
    for lo, hi in pairwise(sorted(events)):
        for i, add in events[lo]:
            if add:
                active[i] = edges[i]
            else:
                del active[i]
        duration = hi - lo
        # Distinct simultaneous paths are ambiguous. Equal paths (including
        # those sampled at different rates) contribute only once.
        candidates = {}
        for edge in active.values():
            piece = edge.clip(lo, hi)
            key = tuple(round(v, 10) for v in (*piece.a, *piece.b))
            if key not in candidates or edge.end - edge.start < candidates[key][0]:
                candidates[key] = (edge.end - edge.start, piece)
        for m in limits:
            if sum(dt <= m * 60 for dt, _ in candidates.values()) == 1:
                scenarios[m]["seconds"] += duration
        eligible = [
            (dt, piece)
            for dt, piece in candidates.values()
            if opts.gapHandling == "linear" or dt <= opts.maxGapMinutes * 60
        ]
        if len(eligible) == 1:
            dt, piece = eligible[0]
            segments.append(piece)
            reason = "interpolated" if dt > opts.maxGapMinutes * 60 else "retained"
        elif eligible:
            reason = "overlap"
        elif candidates:
            reason = "gap"
        elif not stamps or hi <= first or lo >= last:
            reason = "outsideSpan"
        else:
            reason = "break"
        _add_period(timeline, lo, hi, reason)
        seconds[reason] += duration

    return {
        "person": person,
        "rows": sum(map(len, tracks.values())),
        "duplicates": duplicate,
        "conflicts": conflict,
        "invalidPositions": invalid,
        "invalidTimes": invalid_time,
        "outOfOrder": reordered,
        "longestIntervalSeconds": longest,
        "spanSeconds": span,
        "plannedSeconds": end - start if window else None,
        "retainedSeconds": seconds["retained"] + seconds["interpolated"],
        "interpolatedGapSeconds": seconds["interpolated"],
        "gapSeconds": seconds["gap"],
        "outsideSpanSeconds": seconds["outsideSpan"],
        "breakSeconds": seconds["break"],
        "overlapSeconds": seconds["overlap"],
        "timeline": timeline,
        "scenarios": list(scenarios.values()),
    }


def prepare_presence(
    pts: gpd.GeoDataFrame,
    times: pd.Series,
    opts: SpaceTimeCubeOptions,
) -> Presence:
    if not opts.userIdField and not opts.singlePerson:
        raise ValueError("Select a person ID column or confirm that the data is for one person.")
    if opts.alignUserTime:
        raise ValueError("Trajectory duration and exposure require actual time.")
    if opts.cubeMeasure == "dynamic_exposure":
        if not opts.qualityPreview and (opts.envField or "").strip() in {"", "hour", "timestamp"}:
            raise ValueError("Select an environmental indicator for dynamic exposure.")
    elif opts.envField:
        raise ValueError("Presence measures use actual time without an exposure field.")
    window = _window(opts)
    people = _ids(pts, opts.userIdField, "Single person")
    tracks = _ids(pts, opts.trackIdField, "1")
    groups = defaultdict(lambda: defaultdict(list))
    for user, track, time, point in zip(people, tracks, times, pts.geometry, strict=True):
        xy = None
        if point is not None and point.geom_type == "Point" and not point.is_empty:
            x, y = point.x, point.y
            if isfinite(x) and isfinite(y) and abs(x) <= 180 and abs(y) <= 90:
                xy = (x, y)
        timestamp = None if pd.isna(time) else time.tz_localize("UTC").timestamp()
        groups[user][track].append((timestamp, xy))
    fixes, segments = [], []
    rows = [
        _person(user, tracks, window, opts, fixes, segments)
        for user, tracks in sorted(groups.items())
    ]
    if not rows:
        raise ValueError("No trajectory data to inspect.")
    totals = {
        k: sum(row[k] for row in rows)
        for k in rows[0]
        if k not in {"person", "scenarios", "timeline", "plannedSeconds", "longestIntervalSeconds"}
    }
    totals["plannedSeconds"] = len(rows) * (window[1] - window[0]) if window else None
    totals["longestIntervalSeconds"] = max(row["longestIntervalSeconds"] for row in rows)
    totals["scenarios"] = [
        {
            "minutes": s["minutes"],
            "seconds": sum(row["scenarios"][i]["seconds"] for row in rows),
            "excludedIntervals": sum(row["scenarios"][i]["excludedIntervals"] for row in rows),
        }
        for i, s in enumerate(rows[0]["scenarios"])
    ]
    # Score the same strict scenario even when the map fills long gaps.
    # Pool seconds before dividing so a short track cannot outweigh a long one.
    for summary in [*rows, totals]:
        strict = next(
            s["seconds"] for s in summary["scenarios"] if s["minutes"] == opts.maxGapMinutes
        )
        denominator = summary["plannedSeconds"] if window else summary["spanSeconds"]
        summary["strictSeconds"] = strict
        summary["qualityIndex"] = round(100 * strict / denominator, 2) if denominator > 0 else None

    warnings = []
    if totals["invalidTimes"]:
        warnings.append("Tracks with unparseable times contribute no duration. Check the report.")
    if totals["interpolatedGapSeconds"]:
        warnings.append(
            "Linear interpolation includes long gaps. Inspect estimated time carefully."
        )
    if not segments:
        warnings.append("No eligible intervals. Fixes alone contribute zero person-minutes.")
    quality = {
        "maxGapMinutes": opts.maxGapMinutes,
        "gapHandling": opts.gapHandling,
        "people": rows,
        "total": totals,
    }
    return Presence(fixes, segments, quality, warnings, window)
