import math
from collections.abc import Iterator
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import Point

from app.models import AttributeMapping, TimeGeographyOptions

from ..constants import PROCESSED_HEIGHT_FIELD, PROCESSED_NEIGHBORS_FIELD, PROCESSED_TIME_FIELD
from .base import BaseTool


def _parse_timestamps(gdf: gpd.GeoDataFrame, time_field: str, *, utc: bool = False) -> np.ndarray:
    """Parse a column to epoch-milliseconds array.

    gdf columns:
        <time_field> : str | numeric    numeric treated as Unix-s when abs < 1e12,
                                        else Unix-ms; strings parsed by pandas (ISO-8601, etc.)

    ``pd.to_datetime`` treats bare numbers as **nanoseconds** by default,
    which silently produces 1970 dates for real-world timestamps.  We detect
    numeric columns and choose the right unit before converting.
    """
    col = gdf[time_field]

    # If the column is numeric, decide between seconds and milliseconds.
    if pd.api.types.is_numeric_dtype(col):
        sample = float(col.dropna().iloc[0]) if len(col.dropna()) else 0
        if abs(sample) < 1e12:
            # Looks like Unix seconds
            series = pd.to_datetime(col, unit="s", utc=utc)
        else:
            # Looks like Unix milliseconds
            series = pd.to_datetime(col, unit="ms", utc=utc)
    else:
        # String / datetime column — infer per element: real-world exports mix
        # formats within one file (e.g. "11/4/2022 0:07" alongside
        # "2022-09-15 00:02:35"), and bare pd.to_datetime infers the format
        # from the first row only, then raises on the rest.
        series = pd.to_datetime(col, format="mixed", utc=utc)

    if hasattr(series.dt, "tz") and series.dt.tz is not None:
        series = series.dt.tz_localize(None)
    return series.astype("datetime64[ms]").astype(np.int64).values


def _haversine(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Return distance in meters between two lon/lat pairs."""
    r = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1 - a)))


def _stay_windows(
    fixes: np.ndarray,
    timestamps: np.ndarray,
    users: np.ndarray | None,
    lon: np.ndarray,
    lat: np.ndarray,
    labels: np.ndarray | None,
    opts: TimeGeographyOptions,
) -> Iterator[tuple[np.ndarray, int]]:
    """Yield member indices and the fix that determines the end time.

    GPS follows Trackintel's generate_staypoints(method="sliding"). A departure
    timestamps the previous stay and becomes the first fix of the next window.
    Labelled runs instead end at their last matching fix.
    """
    start = 0
    for pos in range(1, len(fixes) + 1):
        first, prev = fixes[start], fixes[pos - 1]
        if pos == len(fixes) or (users is not None and users[fixes[pos]] != users[prev]):
            if labels is not None or opts.includeLastStay:
                yield fixes[start:pos], prev
        else:
            curr = fixes[pos]
            gap = int(timestamps[curr]) - int(timestamps[prev])
            if labels is not None:
                if gap <= opts.timeWindow and labels[curr] == labels[first]:
                    continue
                yield fixes[start:pos], prev
            elif gap <= opts.timeWindow:
                distance = _haversine(lon[first], lat[first], lon[curr], lat[curr])
                if distance < opts.stayDistanceThreshold:
                    continue
                yield fixes[start:pos], curr
            # A long gap discards the open GPS window, even with includeLastStay.
        start = pos


def _gps_centroid(lon: np.ndarray, lat: np.ndarray) -> tuple[float, float]:
    """Give each distinct position equal weight and handle the antimeridian."""
    if len(lon) == 1:
        return float(lon[0]), float(lat[0])
    coords = np.unique(np.column_stack((lon, lat)), axis=0)
    angles = np.deg2rad(coords[:, 0])
    center = math.atan2(np.sin(angles).mean(), np.cos(angles).mean())
    return math.degrees(center), float(coords[:, 1].mean())


def _optimal_z_height(min_lng: float, max_lng: float, min_lat: float, max_lat: float) -> float:
    """Match frontend ToolUtils.calculateOptimalZAxisHeight: 50% of max horizontal spread in meters."""
    spatial_extent = max(max_lng - min_lng, max_lat - min_lat, 1e-9)
    return max(spatial_extent * 111_000 * 0.5, 1000.0)


DAY_MS = 86_400_000


def _hsl_to_rgb(h: float, s: float, lightness: float) -> tuple[int, int, int]:
    c = (1 - abs(2 * lightness - 1)) * s
    x = c * (1 - abs((h / 60.0) % 2 - 1))
    m = lightness - c / 2
    if h < 60:
        r, g, b = c, x, 0.0
    elif h < 120:
        r, g, b = x, c, 0.0
    elif h < 180:
        r, g, b = 0.0, c, x
    elif h < 240:
        r, g, b = 0.0, x, c
    elif h < 300:
        r, g, b = x, 0.0, c
    else:
        r, g, b = c, 0.0, x
    return round((r + m) * 255), round((g + m) * 255), round((b + m) * 255)


def _color_for_user_index(index: int) -> list[int]:
    """Distinct per-user RGBA via the golden-angle hue sequence (matches the
    frontend time-geography-tool colorForUserIndex)."""
    hue = (index * 137.508) % 360.0
    r, g, b = _hsl_to_rgb(hue, 0.65, 0.5)
    return [r, g, b, 220]


class TimeGeographyTool(BaseTool):
    @property
    def id(self) -> str:
        return "time-geography"

    @property
    def name(self) -> str:
        return "Time Geography Analysis"

    @property
    def description(self) -> str:
        return "Build 3D trajectories, optional ground paths and stay points"

    def execute(
        self,
        gdf: gpd.GeoDataFrame,
        options: dict[str, Any],
        attributes: dict[str, Any],
    ) -> list[gpd.GeoDataFrame]:
        """Compute 3D time-geography trajectories and optional stay points.

        gdf columns:
            geometry     : Point            required
            <time_field> : str | numeric    required; column named by attributes["time"];
                                            numeric as Unix-s (<1e12) or Unix-ms
            <stay_field> : any              optional; column named by opts.stayField when
                                            opts.visualizeStay=True; consecutive equal
                                            values form a single stay group
        """
        opts = TimeGeographyOptions.model_validate(options)
        attr = AttributeMapping.model_validate(attributes)
        time_field = attr.time
        if not time_field or time_field not in gdf.columns:
            raise ValueError(f"Time attribute '{time_field}' not found in data")

        timestamps = _parse_timestamps(gdf, time_field, utc=True)
        if (timestamps == np.iinfo(np.int64).min).any():
            raise ValueError(f"Time attribute '{time_field}' contains missing timestamps")

        # Optional per-user split: sort so each user's points are contiguous
        # and time-ordered. Without a user column this is a plain
        # chronological sort (single trajectory). Mirrors the frontend
        # time-geography-tool _preprocessData.
        user_field = opts.userIdField.strip()
        if user_field and user_field in gdf.columns:
            user_ids = gdf[user_field].fillna("unknown").astype(str).values
            order = np.lexsort((timestamps, user_ids))
        else:
            user_field = ""
            user_ids = None
            order = np.argsort(timestamps, kind="stable")
        gdf = gdf.iloc[order].reset_index(drop=True)
        timestamps = timestamps[order]
        if user_ids is not None:
            user_ids = user_ids[order]

        t_min, t_max = timestamps.min(), timestamps.max()

        # Stable per-user index in order of first appearance (drives colors)
        user_index: dict[str, int] = {}
        if user_ids is not None:
            for uid in user_ids:
                if uid not in user_index:
                    user_index[uid] = len(user_index)

        # Per-user time alignment: shift each trajectory by a whole number of
        # days so every user starts on the same date while preserving each
        # observation's time of day. The displayed timeline is re-anchored to
        # the midnight of the earliest day.
        align = bool(user_field) and opts.alignUserTime and len(user_index) > 1
        elapsed = None
        if align:
            days = (timestamps // DAY_MS) * DAY_MS
            user_start_day: dict[str, int] = {}
            for uid, day in zip(user_ids, days):
                cur = user_start_day.get(uid)
                if cur is None or day < cur:
                    user_start_day[uid] = int(day)
            elapsed = np.array(
                [t - user_start_day[u] for t, u in zip(timestamps, user_ids)],
                dtype=np.int64,
            )
            max_elapsed = int(elapsed.max())
            time_progress = (
                elapsed / max_elapsed if max_elapsed > 0 else np.zeros(len(elapsed))
            )
            align_anchor = int((t_min // DAY_MS) * DAY_MS)
            display_timestamps = align_anchor + elapsed
        else:
            # Normalize time 0-1
            t_range = t_max - t_min if t_max != t_min else 1
            time_progress = (timestamps - t_min) / t_range
            display_timestamps = timestamps

        # Compute optimal height in meters (matching frontend formula)
        bounds = gdf.total_bounds  # [minx, miny, maxx, maxy]
        total_height = _optimal_z_height(bounds[0], bounds[2], bounds[1], bounds[3])
        scaled_heights = time_progress * total_height

        # Neighbor indices — connect only points belonging to the same user,
        # so distinct users never get linked into one path.
        n = len(gdf)
        neighbors = []
        for i in range(n):
            nb = []
            if i > 0 and (user_ids is None or user_ids[i - 1] == user_ids[i]):
                nb.append(i - 1)
            if i < n - 1 and (user_ids is None or user_ids[i + 1] == user_ids[i]):
                nb.append(i + 1)
            neighbors.append(nb)

        # Build result GeoDataFrame with 3D geometry
        coords_x = gdf.geometry.x.values
        coords_y = gdf.geometry.y.values
        geom_3d = [Point(x, y, z) for x, y, z in zip(coords_x, coords_y, scaled_heights)]

        result = gdf.copy()
        result = result.set_geometry(geom_3d)
        result[PROCESSED_TIME_FIELD] = time_progress.tolist()
        result[PROCESSED_HEIGHT_FIELD] = scaled_heights.tolist()
        result[PROCESSED_NEIGHBORS_FIELD] = neighbors
        result["_time_progress"] = time_progress.tolist()
        result["_timestamp"] = display_timestamps.tolist()
        result["_original_timestamp_ms"] = timestamps.tolist()
        result["_sequence"] = list(range(n))
        result["latitude"] = coords_y.tolist()
        result["longitude"] = coords_x.tolist()
        result["_dataset_type"] = "time-geography-trajectory"
        result["_layer_config"] = "trajectory-3d"
        if user_ids is not None:
            result["_user_id"] = user_ids.tolist()
            result["color_rgba"] = [
                _color_for_user_index(user_index[u]) for u in user_ids
            ]
        if elapsed is not None:
            result["_elapsed_ms"] = elapsed.tolist()

        outputs = [result]

        # Optional flat 2D ground path — the same trajectory projected onto
        # the map plane (Z=0), reusing the per-user colors and ordering.
        if opts.show2D:
            ground = result.copy()
            ground = ground.set_geometry(
                [Point(x, y, 0.0) for x, y in zip(coords_x, coords_y)]
            )
            ground[PROCESSED_HEIGHT_FIELD] = 0.0
            ground["_dataset_type"] = "time-geography-trajectory-2d"
            outputs.append(ground)

        if opts.visualizeStay:
            stay_field = opts.stayField.strip()
            labels = None
            if stay_field and stay_field in gdf.columns:
                labels = gdf[stay_field].astype("string").str.strip().fillna("").to_numpy()
                fixes = np.arange(n)
            else:
                # Deduplicate GPS observations only for detection. Preserve all
                # input rows, their sequence numbers and links on both paths.
                observations = pd.DataFrame(
                    {"user": user_ids, "time": timestamps, "lon": coords_x, "lat": coords_y}
                )
                fixes = np.flatnonzero(~observations.duplicated().to_numpy())
                dropped = n - len(fixes)
                if dropped:
                    noun = "fix" if dropped == 1 else "fixes"
                    result.attrs["warnings"] = [
                        f"Stay detection ignored {dropped} duplicate GPS {noun}."
                    ]

            stay_rows = []
            for members, end in _stay_windows(
                fixes, timestamps, user_ids, coords_x, coords_y, labels, opts
            ):
                start = members[0]
                start_ms, end_ms = int(timestamps[start]), int(timestamps[end])
                if end_ms - start_ms < opts.minStayMinutes * 60_000:
                    continue
                if labels is None:
                    lon, lat = _gps_centroid(coords_x[members], coords_y[members])
                else:
                    if not labels[start]:
                        continue
                    lon = float(coords_x[members].mean())
                    lat = float(coords_y[members].mean())
                height = float((scaled_heights[start] + scaled_heights[end]) / 2)
                display_start = int(display_timestamps[start])
                display_end = int(display_timestamps[end])
                row = {
                    "geometry": Point(lon, lat, height),
                    PROCESSED_TIME_FIELD: (time_progress[start] + time_progress[end]) / 2,
                    PROCESSED_HEIGHT_FIELD: height,
                    "_timestamp": (display_start + display_end) / 2,
                    "_original_timestamp_ms": (start_ms + end_ms) / 2,
                    "_dataset_type": "stay-point",
                    "_is_stay_point": True,
                    "_stay_id": len(stay_rows),
                    "_stay_duration": (end_ms - start_ms) / 1000,
                    "_stay_start_ms": start_ms,
                    "_stay_end_ms": end_ms,
                    "_stay_point_count": len(members),
                    "latitude": lat,
                    "longitude": lon,
                }
                if labels is not None:
                    row["_stay_label"] = labels[start]
                if user_ids is not None:
                    row["_user_id"] = user_ids[start]
                if elapsed is not None:
                    row["_elapsed_ms"] = (int(elapsed[start]) + int(elapsed[end])) / 2
                stay_rows.append(row)

            if stay_rows:
                outputs.append(gpd.GeoDataFrame(stay_rows, crs=gdf.crs))

        return outputs
