"""Local estimates for paths and reachable networks over environmental polygons."""

from __future__ import annotations

from functools import lru_cache

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely as sh

# The SDK bundles this module unchanged. Keep it free of Flask and SDK imports.
_HOUR = 3600
_DAY = 24 * _HOUR


def _require_fields(frame, *fields):
    for field in fields:
        if field not in frame.columns:
            raise ValueError(f"Missing column {field!r}. Check the dataset schema.")


def _frame(data, name, types):
    if not isinstance(data, gpd.GeoDataFrame) or data.crs is None:
        raise ValueError(f"{name} must be a GeoDataFrame with a CRS.")
    if data.empty or not data.geom_type.isin(types).all() or data.geometry.is_empty.any():
        raise ValueError(f"Expected nonempty {name} geometries of type {types}.")
    return data.reset_index(drop=True)


def _nonnegative(frame, column):
    _require_fields(frame, column)
    values = pd.to_numeric(frame[column], errors="coerce").to_numpy(dtype=float, na_value=np.nan)
    if not np.isfinite(values).all() or (values < 0).any():
        raise ValueError(f"{column} must contain finite nonnegative numbers.")
    return values


def _batches(size, tree_size):
    # A query can return every possible pair, e.g. for duplicate polygons.
    # Bound the intermediate arrays even before checking for invalid overlaps.
    count = max(1, 500_000 // max(1, tree_size))
    for start in range(0, size, count):
        yield slice(start, start + count)


def _environment(env, indicator):
    _require_fields(env, indicator)
    if not env.is_valid.all():
        raise ValueError("Repair invalid environment polygons before estimating exposure.")
    values = pd.to_numeric(env[indicator], errors="coerce").to_numpy(dtype=float, na_value=np.nan)
    hours = None
    if "hour" in env:
        hours = _nonnegative(env, "hour")
        if (hours >= 24).any() or (hours % 1 != 0).any():
            raise ValueError("Environmental hour must be an integer from 0 to 23 UTC.")

    @lru_cache(maxsize=24)
    def index(hour):
        rows = np.arange(len(env)) if hours is None else np.flatnonzero(hours == hour)
        polygons = env.geometry.to_numpy()[rows]
        tree = sh.STRtree(polygons)
        for batch in _batches(len(polygons), len(tree)):
            i, j = tree.query(polygons[batch])
            i += batch.start
            keep = i < j
            if sh.relate_pattern(polygons[i[keep]], polygons[j[keep]], "2********").any():
                raise ValueError("Environmental polygons must not overlap within the same hour.")
        return tree, values[rows]

    return index


def _intersections(geometry, tree):
    """Return original positions and covered fractions along each straight piece."""
    i, j = tree.query(geometry, predicate="intersects")
    # Ignore zero-length boundary touches on lines. An isolated point on a
    # shared edge belongs to the first matching polygon in input order.
    points = sh.get_type_id(geometry[i]) == sh.GeometryType.POINT
    ip, jp = i[points], j[points]
    order = np.lexsort((jp, ip))
    ip, first = np.unique(ip[order], return_index=True)
    jp = jp[order[first]]
    i, j = i[~points], j[~points]
    lines, polygons = geometry[i], tree.geometries[j]
    clipped = sh.intersection(lines, polygons)
    # A path can run along a common boundary. Keep that length only once,
    # using the same input-order rule as for a point.
    boundary = np.flatnonzero(sh.relate_pattern(lines, polygons, "*1*******"))
    assigned = {}
    for k in boundary[np.argsort(j[boundary])]:
        if i[k] in assigned:
            clipped[k] = sh.difference(clipped[k], assigned[i[k]])
            assigned[i[k]] = sh.union(assigned[i[k]], clipped[k])
        else:
            assigned[i[k]] = clipped[k]
    parts, parent = sh.get_parts(clipped, return_index=True)
    hit = sh.length(parts) > 0
    parts, parent = parts[hit], parent[hit]
    source = lines[parent]
    a = sh.line_locate_point(source, sh.get_point(parts, 0), normalized=True)
    b = sh.line_locate_point(source, sh.get_point(parts, -1), normalized=True)
    return (
        np.r_[ip, i[parent]],
        np.r_[jp, j[parent]],
        np.r_[np.zeros(len(ip)), np.minimum(a, b)],
        np.r_[np.ones(len(ip)), np.maximum(a, b)],
    )


def _pieces(geometry):
    """Explode multipart features and bends. Keep row IDs and fractions of row length."""
    parts, rows = sh.get_parts(geometry, return_index=True)
    is_point = sh.get_type_id(parts) == sh.GeometryType.POINT
    line = parts[~is_point]
    xy, parent = sh.get_coordinates(line, return_index=True)
    starts = np.flatnonzero(parent[:-1] == parent[1:])
    segments = sh.linestrings(np.stack([xy[starts], xy[starts + 1]], axis=1))
    idx = rows[~is_point][parent[starts]]
    length = sh.length(segments)
    totals = sh.length(geometry)
    # A stationary Cube interval still has a duration.
    stopped = (~is_point) & (totals[rows] == 0)
    points = np.r_[parts[is_point], sh.get_point(parts[stopped], 0)]
    point_rows = np.r_[rows[is_point], rows[stopped]]
    keep = length > 0
    ids = np.r_[point_rows, idx[keep]]
    shapes = np.r_[points, segments[keep]]
    fraction = np.r_[np.ones(len(points)), length[keep] / totals[idx[keep]]]
    return ids, shapes, fraction


def _hour_seconds(t):
    """Seconds in a repeating hourly window between its first opening and t."""
    days, remainder = np.divmod(t, _DAY)
    return days * _HOUR + np.minimum(remainder, _HOUR)


def _mean_hour_seconds(a, b):
    """Average _hour_seconds along a linearly varying arrival or departure time.

    The cumulative function ramps up for one hour, then stays level for 23.
    Integrate the first partial ramp, all complete ramps and a final partial
    ramp. This also covers horizontal endpoints and multi-day dwell windows.
    """
    start = np.minimum(a, b)
    span = np.abs(b - a)
    offset = start % _DAY
    head = np.clip(_HOUR - offset, 0, span)
    area = head * (span - head / 2)
    end = offset + span
    # Each later full ramp contributes its height times the distance from
    # its midpoint to the end. Sum the arithmetic progression of midpoints.
    full = np.maximum(np.floor((end - _HOUR) / _DAY), 0)
    area += full * _HOUR * (end - ((full + 1) * _DAY + _HOUR) / 2)
    tail = np.clip(end - (full + 1) * _DAY, 0, _HOUR)
    area += tail**2 / 2
    return _hour_seconds(start) + np.divide(area, span, out=np.zeros_like(area), where=span > 0)


def _pdt(frame, hourly):
    """Integrate linearly varying feasible windows on a clipped fraction [a, b]."""
    if (sh.get_num_coordinates(frame.geometry.array) > 2).any():
        raise ValueError("PDT requires individual straight prism fragments.")
    left = _nonnegative(frame, "dwell_start_sec")
    right = _nonnegative(frame, "dwell_end_sec")
    end_time = None
    if hourly:
        early = [_nonnegative(frame, f"earliest_{end}_sec") for end in ("start", "end")]
        end_time = np.maximum(early[0] + left, early[1] + right)

    def integral(rows, a, b, phase):
        def at(f):
            dwell = left[rows] * (1 - f) + right[rows] * f
            if phase is None:
                return dwell
            arrival = phase + early[0][rows] * (1 - f) + early[1][rows] * f
            return arrival, arrival + dwell

        if phase is None:
            return (b - a) * (at(a) + at(b)) / 2
        # The area between the latest and earliest feasible times, within
        # the target hour, is the potential dwell weight for this fragment.
        ea, la = at(a)
        eb, lb = at(b)
        dwell = _mean_hour_seconds(la, lb) - _mean_hour_seconds(ea, eb)
        return (b - a) * np.maximum(dwell, 0)

    return integral, end_time


def _times(frame, time, time_unit, start_time):
    if time is None:
        time = next((k for k in ("_timestamp", "time_value", "timestamp") if k in frame), None)
    if time is None:
        if start_time is None:
            return None
        raw = pd.Series([start_time])
    else:
        _require_fields(frame, time)
        raw = frame[time]
        if time == "_timestamp":
            time_unit = "ms"
    if time_unit not in (None, "s", "ms"):
        raise ValueError("Use time_unit='s' or 'ms'.")
    if time_unit:
        numeric = pd.to_numeric(raw, errors="coerce")
        result = pd.to_datetime(numeric, unit=time_unit, utc=True, errors="coerce")
    else:
        if (
            not pd.api.types.is_datetime64_any_dtype(raw)
            and pd.to_numeric(raw, errors="coerce").notna().any()
        ):
            raise ValueError("Numeric times require time_unit='s' or 'ms'.")
        result = pd.to_datetime(raw, utc=True, format="mixed", errors="coerce")
    if result.isna().any():
        raise ValueError("Every track time must be valid.")
    if time is None:
        return pd.Series(result.iloc[0], index=frame.index)
    return result


def _path(frame, method, multiplier, times):
    """Use consecutive fixes in one group, or preserve existing segment boundaries."""
    geometry = sh.force_2d(frame.geometry.to_numpy())
    seconds = None
    if "duration_seconds" in frame:
        seconds = _nonnegative(frame, "duration_seconds")
    elif (
        method in ("duration", "length")
        and times is not None
        and "_slice" not in frame
        and frame.geom_type.eq("Point").all()
        and len(frame) > 1
    ):
        order = np.argsort(times.to_numpy())
        times = times.iloc[order].reset_index(drop=True)
        seconds = times.diff().dt.total_seconds().to_numpy()[1:]
        if (seconds <= 0).any():
            raise ValueError("GPS timestamps must be distinct within each path.")
        xy = sh.get_coordinates(geometry[order])
        geometry = sh.linestrings(np.stack([xy[:-1], xy[1:]], axis=1))
        multiplier = multiplier[order[:-1]]
        times = times.iloc[:-1]
    elif method == "duration":
        raise ValueError("Duration needs duration_seconds or at least two timed GPS points.")
    return geometry, multiplier, times, seconds


def _windows(hourly, times, rows, duration, pdt_end):
    """Group by UTC hour of day, without iterating over missing days or long gaps."""
    ids = np.arange(len(rows))
    if not hourly:
        yield None, ids, None
        return
    if times is None:
        raise ValueError("Hourly polygons require track times or start_time.")
    start = (times - times.dt.normalize()).dt.total_seconds().to_numpy()[rows]
    if pdt_end is not None:
        if times.nunique() != 1:
            raise ValueError("Each network must have a single anchor start_time.")
        span = pdt_end[rows]
    elif duration is not None:
        # Allocate time along bends in the original traversal order.
        start += pd.Series(duration).groupby(rows).cumsum().to_numpy() - duration
        span = duration
    else:
        span = 0

    for hour in range(24):
        # Seconds since the most recent opening of this repeating hour.
        phase = (start - hour * _HOUR) % _DAY
        take = (phase < _HOUR) | (phase + span > _DAY)
        if take.any():
            yield hour, ids[take], phase[take]


def weighted_mean(values: np.ndarray, weights: np.ndarray, averaging: str) -> float:
    """Combine finite readings or group means using their positive covered weights."""
    total = weights.sum()
    if not np.isfinite(total) or total <= 0:
        raise ValueError("Combined weights must be finite and positive.")
    if averaging == "energy":
        # Scale before subtracting to support opposite, extreme dB readings.
        # Work in log space to preserve tiny but nonzero weights.
        peak = values.max()
        log_energy = np.log(weights) + (values / 10 - peak / 10) * np.log(10)
        ratio = np.logaddexp.reduce(log_energy) - np.log(total)
        mean = peak + ratio * (10 / np.log(10))
    else:
        mean = np.dot(values, weights / total)
    return float(np.clip(mean, values.min(), values.max()))


def _estimate(frame, method, multiplier, times, hourly, index, averaging):
    geometry, multiplier, times, seconds = _path(frame, method, multiplier, times)
    rows, shapes, fraction = _pieces(geometry)
    duration = seconds[rows] * fraction if seconds is not None else None
    scale = multiplier[rows]
    pdt_end = None
    if method == "duration":
        scale = scale * duration
    elif method in ("length", "pdt"):
        if method == "pdt":
            pdt, pdt_end = _pdt(frame, hourly)
        if method != "pdt" or not frame.geom_type.eq("Point").all():
            scale = scale * sh.length(shapes)
    else:
        scale = scale * fraction

    total = scale.sum()
    if method == "pdt":
        total = scale @ pdt(rows, np.zeros(len(rows)), np.ones(len(rows)), None)

    if not np.isfinite(total):
        raise ValueError("Combined track weights must be finite.")
    covered = 0.0
    estimate = np.nan
    for hour, selected, phase in _windows(hourly, times, rows, duration, pdt_end):
        tree, values = index(hour)
        if not len(tree):
            continue
        for batch in _batches(len(selected), len(tree)):
            loc, col, a, b = _intersections(shapes[selected[batch]], tree)
            if not len(loc):
                continue
            hit = selected[batch][loc]
            offset = None if phase is None else phase[batch][loc]
            if method == "pdt":
                portion = pdt(rows[hit], a, b, offset)
            elif duration is not None and offset is not None:
                span = duration[hit]
                elapsed = _hour_seconds(offset + b * span) - _hour_seconds(offset + a * span)
                portion = np.divide(elapsed, span, out=b - a, where=span > 0)
            else:
                portion = b - a
            w = scale[hit] * portion
            valid = np.isfinite(values[col]) & (w > 0)
            if not valid.any():
                continue
            weights, x = w[valid], values[col[valid]]
            # The previous weighted mean represents all earlier batches.
            if covered > 0:
                weights = np.append(weights, covered)
                x = np.append(x, estimate)
            covered = weights.sum()
            estimate = weighted_mean(x, weights, averaging)
    return dict(
        exposure=estimate,
        covered_weight=covered,
        total_weight=total,
        coverage=min(covered / total, 1.0) if total > 0 else np.nan,
    )


def estimate_exposure(
    environment: gpd.GeoDataFrame,
    track: gpd.GeoDataFrame,
    *,
    indicator: str,
    weight: str = "auto",
    weight_column: str | None = None,
    by: str | list[str] | None = None,
    averaging: str = "arithmetic",
    time: str | None = None,
    time_unit: str | None = None,
    start_time=None,
) -> pd.DataFrame:
    """Estimate one polygon indicator per path, network or sampled Prism layer.

    Pass GeoDataFrames with a CRS. An environmental `hour`
    column selects daily UTC readings. Supply start_time for an hourly network.
    Use time for raw GPS fixes, or pass Cube segments with duration_seconds.
    Raw fixes are joined in time order within each group, including any gaps.

    Auto weights use duration for timed paths, length times potential dwell
    time for a Prism network, length for lines, and unit weights for points.
    Pass uniform for one unit per feature (per point for MultiPoints). A
    weight_column multiplies those weights by nonnegative row factors.
    GPS intervals use the earlier fix's factor. Use averaging="energy" for dB.

    The result includes the weighted mean, known and total weights, and their
    ratio (coverage). An unmatched group has a missing estimate. Groups default
    to user_id and track_id when available. Prism slices always stay separate.
    """
    if weight not in ("auto", "uniform", "length", "duration", "pdt"):
        raise ValueError("Choose auto, uniform, length, duration or pdt for weight.")
    if averaging not in ("arithmetic", "energy"):
        raise ValueError("Choose arithmetic or energy for averaging.")
    env = _frame(environment, "environment", ["Polygon", "MultiPolygon"])
    track = _frame(track, "track", ["Point", "LineString", "MultiPoint", "MultiLineString"])
    keys = (
        [c for c in ("user_id", "track_id") if c in track]
        if by is None
        else ([by] if isinstance(by, str) else list(by))
    )
    if "_slice" in track and "_slice" not in keys:
        keys.append("_slice")
    _require_fields(track, *keys)
    reserved = {"indicator", "weight", "exposure", "covered_weight", "total_weight", "coverage"}
    if reserved.intersection(keys):
        raise ValueError("Rename grouping columns that conflict with result fields.")
    if track[keys].isna().any().any():
        raise ValueError("Group identifiers cannot be missing.")
    crs = track.crs
    if not crs.is_projected or crs.axis_info[0].unit_conversion_factor != 1:
        crs = track.estimate_utm_crs()
    track = track.to_crs(crs)
    index = _environment(env.to_crs(crs), indicator)
    hourly = "hour" in env
    factors = _nonnegative(track, weight_column) if weight_column else np.ones(len(track))
    groups = track.groupby(keys, sort=False, observed=True) if keys else [(None, track)]
    output = []
    for _, group in groups:
        labels = {key: group[key].iloc[0] for key in keys}
        if "_slice" in group:
            for field in ("elapsed_sec", "_timestamp"):
                if field in group:
                    if group[field].nunique() != 1:
                        raise ValueError("Group distinct prisms separately with by.")
                    labels[field] = group[field].iloc[0]
        times = _times(group, time, time_unit, start_time)
        method = weight
        if method == "auto":
            if "dwell_start_sec" in group:
                method = "pdt"
            elif "duration_seconds" in group or (
                "_slice" not in group
                and group.geom_type.eq("Point").all()
                and times is not None
                and start_time is None
                and len(group) > 1
            ):
                method = "duration"
            elif group.geom_type.isin(["LineString", "MultiLineString"]).any():
                method = "length"
            else:
                method = "uniform"
        result = _estimate(group, method, factors[group.index], times, hourly, index, averaging)
        output.append({**labels, "indicator": indicator, "weight": method, **result})
    return pd.DataFrame(output)
