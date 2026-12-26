"""Metric space-time kernel density with optional spatial and trajectory overlays."""

from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Any

import geopandas as gpd
import numpy as np
from pyproj import CRS, Transformer
from scipy.spatial import cKDTree
from shapely import polygons
from shapely.geometry import Point

from app.models import AttributeMapping, STKDEOptions

from ..constants import (
    PROCESSED_HEIGHT_FIELD,
    PROCESSED_NEIGHBORS_FIELD,
    PROCESSED_TIME_FIELD,
)
from .base import BaseTool
from .time_geography import _color_for_user_index, _parse_timestamps
from .time_slicing import MAX_FIXED_SLICES, parse_anchor_seconds, slice_edges

STKDE_Z_AXIS_FIELD = "z_axis"
MAX_GRID_CELLS = 2500
MAX_USER_GRID_CELLS = 62_500
MAX_VOXELS = 1_000_000
MAX_PAIRS = 1_048_576
METERS_PER_DEGREE_LAT = 111_320.0  # Legacy geographic-unit options only.


def _robust_spatial_bandwidth(x: np.ndarray, y: np.ndarray) -> float:
    """Frontend-matching robust bandwidth: 0.9 * min(SD, robustSigma) * n^(-1/6)."""
    n = len(x)
    dx = x - x.mean()
    dy = y - y.mean()
    distances = np.sqrt(dx**2 + dy**2)
    sd = math.sqrt(float(np.mean(dx**2 + dy**2)))
    dm = float(np.median(distances))
    robust_sigma = dm / 0.6745 if dm > 0 else sd
    if sd == 0 and dm == 0:
        return 0.0
    return 0.9 * min(sd, robust_sigma) * n ** (-1.0 / 6.0)


def _robust_temporal_bandwidth(t: np.ndarray) -> float:
    """Frontend-matching robust bandwidth: 0.9 * min(sigma, robust) * n^(-1/5)."""
    n = len(t)
    sigma_t = float(np.std(t, ddof=0))
    q25, q75 = np.percentile(t, [25, 75])
    iqr_t = q75 - q25
    robust_t = iqr_t / 1.34 if iqr_t > 0 else sigma_t
    if sigma_t == 0 and iqr_t == 0:
        return 0.0
    return 0.9 * min(sigma_t, robust_t) * n ** (-1.0 / 5.0)


def _point_weights(
    pts: gpd.GeoDataFrame, times: np.ndarray, opts: STKDEOptions, warnings: list[str]
) -> tuple[np.ndarray, str]:
    """Assign point mass before smoothing. Never bridge users or long GPS gaps."""
    if opts.densityMeasure == "point_count":
        return np.ones(len(pts)), "points"

    field = opts.userIdField.strip()
    if field:
        if (
            field not in pts
            or pts[field].isna().any()
            or pts[field].astype(str).str.strip().eq("").any()
        ):
            raise ValueError("Choose a User ID Column with a value for every point.")
        users = pts[field].astype(str).to_numpy()
    elif opts.densityMeasure == "time_weighted" and opts.singlePerson:
        users = np.zeros(len(pts), dtype=int)
    else:
        if opts.densityMeasure == "person_normalized":
            raise ValueError("Choose a User ID Column for person normalization.")
        raise ValueError("Select a User ID Column or confirm a single person for time weighting.")

    _, ids, counts = np.unique(users, return_inverse=True, return_counts=True)
    if opts.densityMeasure == "person_normalized":
        return 1.0 / counts[ids], "persons"

    # A timestamp shared by multiple fixes receives its interval mass only once.
    instants, inverse, duplicates = np.unique(
        np.column_stack((ids, times)),
        axis=0,
        return_inverse=True,
        return_counts=True,
    )
    minutes = np.diff(instants[:, 1]) / 60
    same_user = np.diff(instants[:, 0]) == 0
    skipped = np.count_nonzero(same_user & (minutes > opts.maxGapMinutes))
    if skipped:
        warnings.append(
            f"Excluded {skipped} gaps over {opts.maxGapMinutes:g} min from time weighting."
        )
    half = np.where(same_user & (minutes <= opts.maxGapMinutes), minutes / 2, 0)
    mass = (np.r_[0, half] + np.r_[half, 0]) / duplicates
    if not mass.any():
        raise ValueError(
            "No usable intervals. Check the User ID Column and maximum gap or use point density."
        )
    return mass[inverse.reshape(-1)], "person-min"


def _time_samples(
    times: np.ndarray,
    bandwidth: float,
    opts: STKDEOptions,
    origin_ms: int,
    aligned: bool,
    warnings: list[str],
) -> tuple[np.ndarray, np.ndarray]:
    span = float(times.max())
    count = opts.nTimeSlices or max(10, math.floor(span / (2 * bandwidth)) + 2)
    if count > MAX_FIXED_SLICES and opts.timeSliceMethod != "fixed_duration":
        count = MAX_FIXED_SLICES
        warnings.append(f"Time resolution was limited to {count} slices.")
    if opts.timeSliceMethod == "fixed_duration" and not (
        opts.sliceDurationHours
        and math.isfinite(opts.sliceDurationHours)
        and opts.sliceDurationHours > 0
    ):
        raise ValueError("Slice Duration (hours) must be greater than 0 for fixed duration.")
    if span == 0:
        return np.array([0.0]), np.array([0.0, 1.0])
    if opts.timeSliceMethod == "equal_interval":
        centers = np.linspace(0, span, count) if count > 1 else np.array([times.mean()])
        # The nearest sample owns the trajectory between adjacent midpoints.
        return centers, np.r_[0, (centers[1:] + centers[:-1]) / 2, span]

    anchor = None
    if opts.timeSliceMethod == "fixed_duration" and opts.sliceAnchor and not aligned:
        anchor = parse_anchor_seconds(opts.sliceAnchor, origin_ms)
        if anchor is None or not math.isfinite(anchor):
            warnings.append("Could not parse slice anchor. Slices start at the first point.")
            anchor = None
    edges = slice_edges(
        times, opts.timeSliceMethod, count, (opts.sliceDurationHours or 0) * 3600, anchor, warnings
    )
    return (edges[1:] + edges[:-1]) / 2, edges


def _grid(
    x: np.ndarray,
    y: np.ndarray,
    bandwidth: float,
    requested: float,
    slices: int,
    warnings: list[str],
) -> tuple[np.ndarray, np.ndarray, float]:
    width, height = float(np.ptp(x)) + 2 * bandwidth, float(np.ptp(y)) + 2 * bandwidth
    step = requested or min(width, height) / 50
    limit = min(MAX_USER_GRID_CELLS if requested else MAX_GRID_CELLS, MAX_VOXELS // slices)

    def cells(size: float) -> int:
        return math.ceil(width / size) * math.ceil(height / size)

    if cells(step) > limit:
        # Find the finest square cell that fits, including long, narrow studies.
        low, high = step, max(width, height)
        for _ in range(40):
            mid = (low + high) / 2
            if cells(mid) > limit:
                low = mid
            else:
                high = mid
        step = high
        if requested:
            warnings.append(
                f"Grid cells increased from {requested:g} m to {step:.3g} m to fit the grid limit."
            )

    def centers(values: np.ndarray, extent: float) -> np.ndarray:
        size = math.ceil(extent / step)
        return (values.min() + values.max()) / 2 + (np.arange(size) - (size - 1) / 2) * step

    return centers(x, width), centers(y, height), step


def _spatial_density(
    cells: cKDTree,
    xy: np.ndarray,
    weights: np.ndarray,
    bandwidth: float,
) -> np.ndarray:
    """Sum only supported point/cell pairs, in bounded batches. Units per km²."""
    active = np.flatnonzero(weights > 0)
    batch = max(1, MAX_PAIRS // cells.n)
    density = np.zeros(cells.n)
    for start in range(0, len(active), batch):
        ids = active[start : start + batch]
        pairs = cells.sparse_distance_matrix(cKDTree(xy[ids]), bandwidth, output_type="coo_matrix")
        kernel = (1 - (pairs.data / bandwidth) ** 2) ** 2
        density += np.bincount(pairs.row, kernel * weights[ids[pairs.col]], minlength=cells.n)
    return density * (3e6 / (math.pi * bandwidth**2))


def _build_stkde_trajectory_overlay(
    pts: gpd.GeoDataFrame,
    x: np.ndarray,
    y: np.ndarray,
    t_epoch_ms: np.ndarray,
    t_seconds: np.ndarray,
    t_min_ms: int,
    user_field: str,
    align: bool,
    total_height: float,
    time_edges_s: np.ndarray,
) -> gpd.GeoDataFrame:
    """Build a trajectory overlay in the same visual Z space as the STKDE grid."""
    n = len(pts)
    has_user = bool(user_field) and user_field in pts.columns
    user_ids = pts[user_field].fillna("unknown").astype(str).values if has_user else None

    order = np.lexsort((t_seconds, user_ids)) if user_ids is not None else np.argsort(t_seconds)

    if len(time_edges_s) < 2:
        t_min_s = float(np.min(t_seconds))
        time_edges_s = np.array([t_min_s, t_min_s + 1.0], dtype=np.float64)
    z_edges = np.linspace(0.0, total_height, len(time_edges_s))
    z_values = np.interp(t_seconds, time_edges_s, z_edges)
    z_values = np.clip(z_values, 0.0, total_height)

    display_timestamps = (
        t_min_ms + np.rint(t_seconds * 1000.0).astype(np.int64)
        if align
        else t_epoch_ms.astype(np.int64)
    )
    time_progress = z_values / total_height if total_height > 0 else np.zeros(n, dtype=np.float64)

    result = pts.iloc[order].copy().reset_index(drop=True)
    ordered_x = x[order]
    ordered_y = y[order]
    ordered_z = z_values[order]
    result = result.set_geometry(
        [Point(px, py, pz) for px, py, pz in zip(ordered_x, ordered_y, ordered_z, strict=True)]
    )

    ordered_users = user_ids[order] if user_ids is not None else None
    neighbors: list[list[int]] = []
    for i in range(n):
        nb = []
        if i > 0 and (ordered_users is None or ordered_users[i - 1] == ordered_users[i]):
            nb.append(i - 1)
        if i < n - 1 and (ordered_users is None or ordered_users[i + 1] == ordered_users[i]):
            nb.append(i + 1)
        neighbors.append(nb)

    ordered_progress = time_progress[order]
    ordered_timestamps = display_timestamps[order]
    result[PROCESSED_TIME_FIELD] = ordered_progress.tolist()
    result[PROCESSED_HEIGHT_FIELD] = ordered_z.tolist()
    result[PROCESSED_NEIGHBORS_FIELD] = neighbors
    result["_time_progress"] = ordered_progress.tolist()
    result["_timestamp"] = ordered_timestamps.tolist()
    result["_sequence"] = list(range(n))
    result["latitude"] = ordered_y.tolist()
    result["longitude"] = ordered_x.tolist()
    result["_dataset_type"] = "time-geography-trajectory"
    result["_layer_config"] = "trajectory-3d"

    if ordered_users is not None:
        user_index: dict[str, int] = {}
        for uid in ordered_users:
            if uid not in user_index:
                user_index[uid] = len(user_index)
        result["_user_id"] = ordered_users.tolist()
        result["color_rgba"] = [_color_for_user_index(user_index[uid]) for uid in ordered_users]

    if align:
        result["_elapsed_ms"] = np.rint(t_seconds[order] * 1000.0).astype(np.int64).tolist()

    return result


class STKDETool(BaseTool):
    @property
    def id(self) -> str:
        return "stkde"

    @property
    def name(self) -> str:
        return "Space-Time Kernel Density Estimation"

    @property
    def description(self) -> str:
        return "Compute space-time kernel density surfaces using Epanechnikov kernels"

    @property
    def execution_policy(self) -> str:
        return "backend_only"

    def execute(
        self,
        gdf: gpd.GeoDataFrame,
        options: dict[str, Any],
        attributes: dict[str, Any],
    ) -> list[gpd.GeoDataFrame]:
        """Compute STKDE density surfaces as 3D Z-stacked polygons.

        gdf columns:
            geometry     : Point            required
            <time_field> : str | numeric    required; column named by attributes["time"];
                                            parsed as Unix-ms integer
        """
        opts = STKDEOptions.model_validate(options)
        attr = AttributeMapping.model_validate(attributes)
        time_field = attr.time
        if not time_field or time_field not in gdf.columns:
            raise ValueError(f"Time attribute '{time_field}' not found in data")

        # Filter to points only
        mask = gdf.geometry.geom_type == "Point"
        pts = gdf[mask].reset_index(drop=True)
        if pts.empty:
            raise ValueError("STKDE requires Point geometries")

        # Extract coordinates and timestamps (seconds offset from min). The
        # shared parser tolerates mixed string formats within one file and
        # numeric Unix-seconds/ms columns.
        x = pts.geometry.x.values.astype(np.float64)
        y = pts.geometry.y.values.astype(np.float64)
        if (np.abs(y) > 90).any() or (np.abs(x) > 180).any() or not np.isfinite(x + y).all():
            raise ValueError("STKDE requires valid WGS84 coordinates.")
        t_epoch_ms = _parse_timestamps(pts, time_field, utc=True)
        if np.any(t_epoch_ms == np.iinfo(np.int64).min):
            raise ValueError("Every STKDE point needs a valid timestamp.")
        t_min_ms = int(t_epoch_ms.min())

        # Optional per-user time alignment: measure each event as elapsed time
        # from its own user's first observation so users tracked over different
        # date ranges overlap on a shared elapsed timeline. Only active when a
        # user field is provided and more than one distinct user is present.
        # Mirrors the frontend tf_stkde.
        user_field = opts.userIdField.strip()
        align = False
        if opts.alignUserTime and user_field and user_field in pts.columns:
            user_ids = pts[user_field].fillna("unknown").astype(str).values
            user_start: dict[str, int] = {}
            for uid, t_ms in zip(user_ids, t_epoch_ms, strict=True):
                cur = user_start.get(uid)
                if cur is None or int(t_ms) < cur:
                    user_start[uid] = int(t_ms)
            align = len(user_start) > 1
            if align:
                t_seconds = np.array(
                    [
                        (int(t_ms) - user_start[uid]) / 1000.0
                        for t_ms, uid in zip(t_epoch_ms, user_ids, strict=True)
                    ],
                    dtype=np.float64,
                )
        if not align:
            t_seconds = ((t_epoch_ms - t_min_ms) / 1000.0).astype(np.float64)

        warnings: list[str] = []
        weights, unit = _point_weights(pts, t_seconds, opts, warnings)
        # Run the entire kernel and grid in a local metric CRS. Keep WGS84
        # for the trajectory and transform only the output polygons back.
        lon0 = float(np.degrees(np.angle(np.mean(np.exp(1j * np.radians(x))))))
        crs = CRS.from_proj4(f"+proj=aeqd +lat_0={y.mean()} +lon_0={lon0} +datum=WGS84 +units=m")
        east, north = Transformer.from_crs(4326, crs, always_xy=True).transform(x, y)
        xy = np.column_stack((east, north))
        if not np.isfinite(xy).all():
            raise ValueError("STKDE needs valid WGS84 points in a local study area.")
        h_space = (
            opts.spatialBandwidthMeters
            or (opts.spatialBandwidth or 0) * METERS_PER_DEGREE_LAT
            or _robust_spatial_bandwidth(east, north)
        )
        if h_space <= 0 or (
            np.ptp(east) == np.ptp(north) == 0
            and not (opts.spatialBandwidthMeters or opts.spatialBandwidth)
        ):
            h_space = 50.0
            warnings.append("All locations coincide. Using a 50 m spatial bandwidth.")
        h_time = opts.temporalBandwidth or _robust_temporal_bandwidth(t_seconds) or 60.0
        centers, edges = _time_samples(t_seconds, h_time, opts, t_min_ms, align, warnings)
        count = len(centers)
        requested = opts.cellSizeMeters or (opts.cellSize or 0) * METERS_PER_DEGREE_LAT
        if requested < 0 or not math.isfinite(requested):
            raise ValueError("Grid cell size must be finite and nonnegative.")
        xs, ys, step = _grid(east, north, h_space, requested, count, warnings)
        cells = cKDTree(np.column_stack([v.ravel() for v in np.meshgrid(xs, ys)]))
        density = np.zeros((count, cells.n))
        covered = np.zeros(len(pts), dtype=bool)
        for i, center in enumerate(centers):
            distance = np.abs(t_seconds - center)
            active = distance < h_time
            covered |= active
            # Temporal kernel is per hour. Points outside its support have
            # exactly zero mass and never reach the spatial distance search.
            wt = np.zeros(len(pts))
            wt[active] = (1 - (distance[active] / h_time) ** 2) ** 2 * (15 * 3600 / (16 * h_time))
            density[i] = _spatial_density(cells, xy, wt * weights, h_space)

        if not covered.all():
            warnings.append(
                f"{len(pts) - covered.sum():,} of {len(pts):,} points miss every time window. "
                "Use automatic equal intervals, shorter slices or a wider temporal bandwidth."
            )
        positive = density[density > 0]
        thresholds = np.percentile(positive, [90, 97.5, 99]) if positive.size else np.array([])
        if not positive.size:
            warnings.append(
                "No 3D hotspots. Check the time windows, grid size and spatial bandwidth."
            )
        total_height = max(max(len(xs), len(ys)) * step / 2, 1000.0)
        cell_height = total_height / count
        times_ms = t_min_ms + np.rint(centers * 1000).astype(np.int64)
        edges_ms = t_min_ms + np.rint(edges * 1000).astype(np.int64)
        iso = [datetime.fromtimestamp(ms / 1000, tz=UTC).isoformat() for ms in times_ms]
        labels = [
            datetime.fromtimestamp(ms / 1000, tz=UTC).strftime("%Y-%m-%d %H:%M:%S")
            for ms in edges_ms
        ]
        ranges = [f"{a} – {b}" for a, b in zip(labels[:-1], labels[1:], strict=True)]

        def layer(
            indices: np.ndarray, heights: np.ndarray, fields: dict[str, Any]
        ) -> gpd.GeoDataFrame:
            if not indices.size:
                return gpd.GeoDataFrame(geometry=[], crs="EPSG:4326")
            corners = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]]) * (step / 2)
            rings = np.empty((len(indices), 5, 3))
            rings[:, :, :2] = cells.data[indices, None, :] + corners
            rings[:, :, 2] = heights[:, None]
            frame = gpd.GeoDataFrame(
                {
                    "z": heights,
                    STKDE_Z_AXIS_FIELD: heights,
                    "density_measure": opts.densityMeasure,
                    "cell_size_m": step,
                    **fields,
                },
                geometry=polygons(rings),
                crs=crs,
            )
            return frame.to_crs(epsg=4326)

        # Percentiles are pooled across all nonzero space-time cells. Match
        # the historical strict lower bound for the outer band, including ties.
        bands = np.zeros(density.shape, dtype=np.uint8)
        if thresholds.size:
            q90, q975, q99 = thresholds
            bands[density > q90] = 1
            bands[density >= q975] = 2
            bands[density >= q99] = 3
        outputs = []
        for band in (1, 2, 3):
            times, indices = np.nonzero(bands == band)
            fields = {
                "classification": band,
                "density": density[times, indices],
                "density_unit": f"{unit}/km²/h",
                "time_slice_index": times,
                "time_slice_count": count,
                "time_value": np.asarray(iso)[times],
                "_timestamp": times_ms[times],
                PROCESSED_HEIGHT_FIELD: cell_height,
                "side_length": max(len(xs), len(ys)) * step / METERS_PER_DEGREE_LAT,
            }
            if align:
                fields["_elapsed_ms"] = times_ms[times] - t_min_ms
            if opts.timeSliceMethod != "equal_interval":
                fields["time_range"] = np.asarray(ranges)[times]
            outputs.append(layer(indices, times * cell_height, fields))

        outputs[0].attrs["warnings"] = warnings
        outputs[0].attrs["stkde"] = {
            "densityMeasure": opts.densityMeasure,
            "densityUnit": f"{unit}/km²/h",
            "totalWeight": float(weights.sum()),
            "cellSizeMeters": step,
            "spatialBandwidthMeters": h_space,
            "temporalBandwidthSeconds": h_time,
            "sliceCount": count,
            "sliceTimesMs": times_ms.tolist(),
            "sliceEdgesMs": edges_ms.tolist(),
            "aligned": align,
            "coveredPoints": int(covered.sum()),
            "inputPoints": len(pts),
            "gridCells": cells.n,
            "thresholds": thresholds.tolist(),
        }
        if opts.groundProjection:
            ground = _spatial_density(cells, xy, weights, h_space)
            indices = np.flatnonzero(ground > 0)
            outputs.append(
                layer(
                    indices,
                    np.zeros(len(indices)),
                    {
                        "ground_projection": True,
                        "density": ground[indices],
                        "density_unit": f"{unit}/km²",
                        PROCESSED_HEIGHT_FIELD: 0.0,
                    },
                )
            )
        if opts.showTrajectory:
            outputs.append(
                _build_stkde_trajectory_overlay(
                    pts,
                    x,
                    y,
                    t_epoch_ms,
                    t_seconds,
                    t_min_ms,
                    user_field,
                    align,
                    total_height,
                    edges,
                )
            )
        return outputs
