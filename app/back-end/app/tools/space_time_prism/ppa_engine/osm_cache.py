"""Expandable, file-backed OSM coverage cache (no user or prism state).

Each disk entry represents one successfully queried rectangle, including empty
ones. Coverage is subtracted geometrically; road bounds are never used to infer
coverage. Whole OSM ways are retained and merged by way ID.
"""
from __future__ import annotations

import errno
import hashlib
import json
import logging
import math
import os
import threading
import time
import uuid
from collections import OrderedDict
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import geopandas as gpd
import pandas as pd

from ..road_network import CoverageLimit, DownloadBudget

logger = logging.getLogger(__name__)

BBox = tuple[float, float, float, float]
_OSM_CACHE_MAX = 8
_CACHE_VERSION = "v2"  # old rounded keys/unchecked replies cannot prove coverage
_MEMORY_LOCK = threading.RLock()
_DOWNLOAD_LOCK = threading.Lock()


@dataclass
class _Region:
    bbox: BBox
    roads: gpd.GeoDataFrame
    fetched_at: float


# Exact coverage keys, including directory and query/schema namespace.
_osm_cache: OrderedDict[tuple, _Region] = OrderedDict()


def _cache_dir() -> Path:
    raw = os.environ.get("STP_OSM_CACHE_DIR")
    base = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache"))
    return (Path(raw) if raw else base / "ChronoGeoLab" / "osm-cache") / _CACHE_VERSION


def _setting(name: str, default: float) -> float:
    try:
        value = float(os.environ.get(name, default))
        if math.isfinite(value) and value >= 0:
            return value
    except ValueError:
        pass
    return default


@contextmanager
def _disk_lock(directory: Path):
    """Coordinate downloads and index updates across Gunicorn/desktop processes.

    If the optional disk cache is unavailable, continue with memory only.
    """
    try:
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        handle = (directory / ".lock").open("a+b")
    except OSError as exc:
        logger.warning("OSM disk cache unavailable: %s", exc)
        yield None
        return

    with handle:
        try:
            if os.name == "nt":
                import msvcrt

                # Ensure a lockable byte exists. Closing the file releases the lock.
                handle.seek(0, os.SEEK_END)
                if handle.tell() == 0:
                    handle.write(b"\0")
                    handle.flush()
                while True:
                    handle.seek(0)
                    try:
                        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                        break
                    except OSError as exc:
                        if exc.errno not in (errno.EACCES, errno.EDEADLK):
                            raise
                        time.sleep(0.05)
            else:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        except OSError as exc:
            logger.warning("OSM disk cache lock unavailable: %s", exc)
            yield None
            return
        yield directory


def _read_index(directory: Path) -> dict:
    try:
        with (directory / "index.json").open() as fh:
            data = json.load(fh)
        if not isinstance(data, dict):
            return {}
        index = {}
        for name, meta in data.items():
            try:
                if (Path(name).name != name or not name.endswith(".pkl")
                        or not isinstance(meta["mode"], str)
                        or not _valid_bbox(tuple(meta["bbox"]))
                        or not math.isfinite(meta["fetched_at"])
                        or not isinstance(meta["size"], int) or meta["size"] < 0
                        or not (directory / name).is_file()):
                    continue
            except (KeyError, TypeError, ValueError):
                continue
            index[name] = meta
        return index
    except (OSError, ValueError):
        return {}


def _write_index(directory: Path, index: dict) -> None:
    tmp = directory / "index.tmp"
    with tmp.open("w") as fh:
        json.dump(index, fh)
    os.replace(tmp, directory / "index.json")


def _disk_read(directory: Path, name: str) -> gpd.GeoDataFrame | None:
    try:
        roads = pd.read_pickle(directory / name)
        if (isinstance(roads, gpd.GeoDataFrame) and roads.crs is not None
                and roads.crs.to_epsg() == 4326 and "osm_provenance" in roads.attrs):
            return roads
    except Exception:
        logger.debug("Unreadable OSM cache entry %s", name)
    return None


def _disk_put(directory: Path, index: dict, mode: str, region: _Region) -> None:
    """Publish payload before metadata, evict oldest downloads to bound disk use."""
    name = f"{uuid.uuid4().hex}.pkl"
    path = directory / name
    tmp = path.with_suffix(".tmp")
    try:
        region.roads.to_pickle(tmp)
        os.replace(tmp, path)
        next_index = dict(index)
        next_index[name] = {
            "bbox": list(region.bbox),
            "mode": mode,
            "fetched_at": region.fetched_at,
            "size": path.stat().st_size,
            "osm_provenance": region.roads.attrs["osm_provenance"],
        }
        # Replace expired/superseded copies of this exact rectangle, not other
        # overlapping rectangles (whose uncovered portions may still be useful).
        for key, meta in index.items():
            if meta["mode"] == mode and tuple(meta["bbox"]) == region.bbox:
                next_index.pop(key, None)
        limit = _setting("STP_OSM_CACHE_MAX_MB", 2048) * 1024**2
        size = sum(meta["size"] for meta in next_index.values())
        for key in sorted(next_index, key=lambda k: next_index[k]["fetched_at"]):
            if size <= limit:
                break
            size -= next_index.pop(key)["size"]
        _write_index(directory, next_index)
        discarded = (set(index) | {name}) - set(next_index)
        index.clear()
        index.update(next_index)
        for key in discarded:
            (directory / key).unlink(missing_ok=True)
        # Recover any orphan payload/temp file left by a process interrupted
        # before publishing the index. We own the disk lock here.
        for file in directory.glob("*.pkl"):
            if file.name not in index:
                file.unlink(missing_ok=True)
        for file in directory.glob("*.tmp"):
            file.unlink(missing_ok=True)
    except OSError as exc:
        logger.warning("OSM disk cache write failed: %s", exc)
        with suppress(OSError):
            tmp.unlink(missing_ok=True)
            if name not in index:
                path.unlink(missing_ok=True)


def _valid_bbox(bbox: BBox) -> bool:
    return (
        len(bbox) == 4 and all(math.isfinite(v) for v in bbox)
        and bbox[0] < bbox[2] and bbox[1] < bbox[3]
    )


def _intersection(a: BBox, b: BBox) -> BBox | None:
    w, s, e, n = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    return (w, s, e, n) if w < e and s < n else None


def _subtract(a: BBox, b: BBox) -> list[BBox]:
    """Return disjoint positive-area rectangles covering a minus b."""
    overlap = _intersection(a, b)
    if overlap is None:
        return [a]
    w, s, e, n = a
    x1, y1, x2, y2 = overlap
    return [
        rect for rect in [(w, s, x1, n), (x2, s, e, n), (x1, s, x2, y1), (x1, y2, x2, n)]
        if rect[0] < rect[2] and rect[1] < rect[3]
    ]


def _clip(roads: gpd.GeoDataFrame, bbox: BBox) -> gpd.GeoDataFrame:
    """Keep whole ways intersecting the box; do not split at cache seams."""
    w, s, e, n = bbox
    return roads.cx[w:e, s:n].copy() if not roads.empty else roads


def _remember(directory: Path, mode: str, region: _Region) -> None:
    key = (directory, mode, region.bbox)
    with _MEMORY_LOCK:
        _osm_cache[key] = region
        _osm_cache.move_to_end(key)
        while len(_osm_cache) > _OSM_CACHE_MAX:
            _osm_cache.popitem(last=False)


def _fresh(fetched_at: float, now: float, max_days: float) -> bool:
    return max_days == 0 or now - fetched_at <= max_days * 86400


def _download(
    bbox: BBox, mode: str, fetch_fn, additional_bboxes: tuple[BBox, ...] = (),
    budget: DownloadBudget | None = None,
) -> _Region | None:
    try:
        if fetch_fn is None:
            from ..road_network import _fetch_osm_roads

            kwargs = {"additional_bboxes": additional_bboxes} if additional_bboxes else {}
            if budget is not None:
                kwargs["budget"] = budget
            roads = _fetch_osm_roads(bbox, buffer_deg=0.0, mode=mode, **kwargs)
        else:
            roads = fetch_fn(bbox, buffer_deg=0.0)
    except CoverageLimit:
        raise
    except Exception as exc:
        logger.warning("OSM download failed for %s: %s", bbox, exc)
        return None
    # A successful empty GeoDataFrame proves coverage, None does not.
    if not isinstance(roads, gpd.GeoDataFrame) or roads.crs is None:
        return None
    if roads.crs.to_epsg() != 4326:
        return None
    now = time.time()
    roads.attrs["osm_provenance"] = [{
        "downloaded_at": datetime.fromtimestamp(now, UTC).isoformat(),
        "osm_timestamp": roads.attrs.get("osm_timestamp"),
    }]
    return _Region(bbox, roads, now)


def merge_road_frames(frames: list[gpd.GeoDataFrame]) -> gpd.GeoDataFrame:
    """Merge whole ways across query seams. Supply the newest frames first."""
    nonempty = [f for f in frames if not f.empty]
    if len(nonempty) > 1:
        roads = gpd.GeoDataFrame(pd.concat(nonempty, ignore_index=True), crs="EPSG:4326")
    elif nonempty:
        roads = nonempty[0].copy()
    else:
        roads = frames[0].copy()
    if "osm_id" in roads:
        # Every real OSM row has a way ID. Preserve ID-less injected test data.
        known = roads["osm_id"].notna()
        roads = roads.loc[~known | ~roads["osm_id"].duplicated()].sort_values(
            "osm_id", kind="stable", ignore_index=True
        )
    provenance = {
        (entry["downloaded_at"], entry["osm_timestamp"])
        for frame in frames for entry in frame.attrs.get("osm_provenance", [])
    }
    roads.attrs["osm_provenance"] = [
        {"downloaded_at": fetched, "osm_timestamp": snapshot}
        for fetched, snapshot in sorted(provenance, key=lambda item: (item[0], item[1] or ""))
    ]
    roads.attrs.pop("osm_content_hash", None)
    return roads


def _assemble(bbox: BBox, regions: list[_Region]) -> _Region:
    regions = sorted(regions, key=lambda r: r.fetched_at, reverse=True)
    roads = merge_road_frames([_clip(r.roads, bbox) for r in regions])
    columns = sorted(c for c in roads.columns if c != roads.geometry.name)
    roads.attrs["osm_content_hash"] = road_content_hash(roads, columns)
    return _Region(bbox, roads, min(r.fetched_at for r in regions))


def _resolve(
    bbox: BBox, mode: str, directory: Path, disk: Path | None, fetch_fn,
    budget: DownloadBudget | None = None,
) -> tuple[_Region | None, str]:
    now = time.time()
    age = _setting("STP_OSM_CACHE_MAX_AGE_DAYS", 0)
    key = (directory, mode, bbox)
    remaining = [bbox]
    regions: list[_Region] = []

    def consume(region: _Region) -> None:
        nonlocal remaining
        regions.append(region)
        remaining = [piece for rect in remaining for piece in _subtract(rect, region.bbox)]

    # Memory first, newest before older, then all relevant persistent fragments.
    with _MEMORY_LOCK:
        memory = sorted(_osm_cache.items(), key=lambda item: item[1].fetched_at, reverse=True)
    for cached_key, region in memory:
        if cached_key[:2] != key[:2] or not _fresh(region.fetched_at, now, age):
            continue
        if any(_intersection(rect, region.bbox) for rect in remaining):
            consume(region)
            with _MEMORY_LOCK:
                if cached_key in _osm_cache:
                    _osm_cache.move_to_end(cached_key)

    used_disk = False
    index = _read_index(disk) if disk is not None and remaining else {}
    if disk is not None:
        entries = sorted(index.items(), key=lambda item: item[1]["fetched_at"], reverse=True)
        for name, meta in entries:
            if meta["mode"] != mode or not _fresh(meta["fetched_at"], now, age):
                continue
            box = tuple(meta["bbox"])
            if not any(_intersection(rect, box) for rect in remaining):
                continue
            roads = _disk_read(disk, name)
            if roads is None:
                continue
            region = _Region(box, roads, meta["fetched_at"])
            consume(region)
            used_disk = True
            _remember(directory, mode, region)
            if not remaining:
                break

    had_cache = bool(regions)
    if remaining:
        # Only successfully downloaded rectangles are added to coverage. Keep
        # them even if a later rectangle fails, but never return a partial graph.
        # Batch missing boxes into one Overpass union query where possible:
        # a ring expansion need not pay four HTTP round trips. Split its
        # successful response into independently indexed coverage rectangles.
        if fetch_fn is None and len(remaining) > 1:
            batch = _download(remaining[0], mode, None, tuple(remaining[1:]), budget)
            if batch is None:
                return None, "incomplete"
            downloads = (
                _Region(rect, _clip(batch.roads, rect), batch.fetched_at) for rect in remaining
            )
        else:
            downloads = (_download(rect, mode, fetch_fn, budget=budget) for rect in remaining)
        for region in downloads:
            if region is None:
                return None, "incomplete"
            regions.append(region)
            _remember(directory, mode, region)
            if disk is not None:
                _disk_put(disk, index, mode, region)
        source = "expanded" if had_cache else "network"
    else:
        source = "disk" if used_disk else "memory-extent"

    result = _assemble(bbox, regions)
    _remember(directory, mode, result)
    return result, source


def fetch_or_cache_osm_roads(
    bbox: BBox, mode: str, *, fetch_fn=None, source_out: list[str] | None = None,
    budget: DownloadBudget | None = None,
) -> gpd.GeoDataFrame | None:
    """Return roads only when fresh successful queries cover the entire bbox.

    source_out receives memory, memory-extent, disk, network, expanded, or
    incomplete. Cache namespaces preserve mode-specific filters and tag schema.
    """
    bbox = tuple(float(v) for v in bbox)
    if not _valid_bbox(bbox):
        raise ValueError("OSM cache requires a finite, non-empty bounding box.")
    directory = _cache_dir()
    key = (directory, mode, bbox)

    def memory_hit() -> _Region | None:
        with _MEMORY_LOCK:
            hit = _osm_cache.get(key)
            age = _setting("STP_OSM_CACHE_MAX_AGE_DAYS", 0)
            if hit is not None and _fresh(hit.fetched_at, time.time(), age):
                _osm_cache.move_to_end(key)
                return hit
            return None

    result = memory_hit()
    source = "memory"
    if result is None:
        # Only misses queue behind an ongoing network download. Recheck after
        # waiting in case that request supplied the exact coverage we need.
        with _DOWNLOAD_LOCK:
            result = memory_hit()
            if result is None:
                with _disk_lock(directory) as disk:
                    result, source = _resolve(bbox, mode, directory, disk, fetch_fn, budget)
    if source_out is not None:
        source_out.append(source)
    logger.info("OSM roads: %s, mode=%s bbox=%s", source, mode, bbox)
    return result.roads if result is not None else None


def clear_osm_cache() -> None:
    with _MEMORY_LOCK:
        _osm_cache.clear()


def osm_cache_size() -> int:
    with _MEMORY_LOCK:
        return len(_osm_cache)


def road_content_hash(roads: gpd.GeoDataFrame, columns: list[str]) -> str:
    """Hash all geometries and selected tags, not a potentially stale sample."""
    tags = roads[columns].astype(str).copy()
    tags["_geometry_wkb"] = roads.geometry.to_wkb()
    hashes = pd.util.hash_pandas_object(tags, index=False).to_numpy()
    return hashlib.sha256(repr(columns).encode() + hashes.tobytes()).hexdigest()


def osm_cache_note(roads: gpd.GeoDataFrame, source: str = "") -> str:
    provenance = roads.attrs.get("osm_provenance")
    if not provenance:
        return ""
    sources = {
        "memory": "memory cache", "memory-extent": "memory cache",
        "disk": "disk cache", "network": "downloaded",
        "expanded": "cached roads + new coverage",
    }
    dates = sorted({p["downloaded_at"] for p in provenance})
    snapshots = sorted({p["osm_timestamp"] for p in provenance if p["osm_timestamp"]})
    unknown = any(not p["osm_timestamp"] for p in provenance)
    snapshot_text = ", ".join(snapshots) or "unavailable"
    if unknown and snapshots:
        snapshot_text += " (some unknown)"
    digest = roads.attrs.get("osm_content_hash")
    if digest is None:
        columns = sorted(c for c in roads.columns if c != roads.geometry.name)
        digest = road_content_hash(roads, columns)
    return (
        f"OSM network ({sources.get(source, 'cache/download')}): "
        f"snapshot(s) {snapshot_text}; retrieved {dates[0]} to {dates[-1]}; "
        f"road content SHA-256 {digest}."
    )
