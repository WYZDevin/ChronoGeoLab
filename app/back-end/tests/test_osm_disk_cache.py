"""Persistent on-disk OSM cache + containment reuse.

The disk cache directory is isolated per test by the autouse
``_isolate_osm_disk_cache`` fixture in conftest.py (STP_OSM_CACHE_DIR → tmp).
"""
import geopandas as gpd
from shapely.geometry import LineString

from app.tools.space_time_prism.ppa_engine import fetch_or_cache_osm_roads
from app.tools.space_time_prism.ppa_engine.extent import clear_osm_cache, osm_cache_size


def _roads() -> gpd.GeoDataFrame:
    return gpd.GeoDataFrame(
        {"highway": ["primary", "primary", "primary"]},
        geometry=[
            LineString([(0.0, 0.0), (0.1, 0.1)]),
            LineString([(0.2, 0.2), (0.3, 0.3)]),
            LineString([(0.9, 0.9), (1.0, 1.0)]),
        ],
        crs="EPSG:4326",
    )


def _counting_fetch():
    calls = {"n": 0}

    def fetch(bbox, buffer_deg=0.0):
        calls["n"] += 1
        return _roads()

    return fetch, calls


def test_disk_cache_survives_memory_clear():
    fetch, calls = _counting_fetch()
    bbox = (0.0, 0.0, 1.0, 1.0)

    a = fetch_or_cache_osm_roads(bbox, "driving", fetch_fn=fetch)
    assert a is not None and calls["n"] == 1

    clear_osm_cache()                       # wipe in-memory; disk persists
    assert osm_cache_size() == 0

    b = fetch_or_cache_osm_roads(bbox, "driving", fetch_fn=fetch)
    assert b is not None
    assert calls["n"] == 1                   # served from disk — no new download


def test_contained_bbox_reuses_larger_download_in_memory():
    fetch, calls = _counting_fetch()
    fetch_or_cache_osm_roads((0.0, 0.0, 1.0, 1.0), "driving", fetch_fn=fetch)
    assert calls["n"] == 1

    # A smaller bbox fully inside the cached one is reused (clipped), not fetched.
    out = fetch_or_cache_osm_roads((0.0, 0.0, 0.35, 0.35), "driving", fetch_fn=fetch)
    assert out is not None
    assert calls["n"] == 1
    assert len(out) == 2                     # the far 0.9–1.0 segment is clipped out


def test_contained_bbox_reuses_from_disk_after_memory_clear():
    fetch, calls = _counting_fetch()
    fetch_or_cache_osm_roads((0.0, 0.0, 1.0, 1.0), "driving", fetch_fn=fetch)
    clear_osm_cache()

    out = fetch_or_cache_osm_roads((0.0, 0.0, 0.35, 0.35), "driving", fetch_fn=fetch)
    assert out is not None and calls["n"] == 1
    assert len(out) == 2


def test_disjoint_bbox_does_not_reuse():
    fetch, calls = _counting_fetch()
    fetch_or_cache_osm_roads((0.0, 0.0, 0.4, 0.4), "driving", fetch_fn=fetch)
    # A bbox not contained in the cached one must trigger a fresh download.
    fetch_or_cache_osm_roads((5.0, 5.0, 6.0, 6.0), "driving", fetch_fn=fetch)
    assert calls["n"] == 2


def _world_roads():
    """A connected street and a branch, with ways spanning download boundaries."""
    return gpd.GeoDataFrame(
        {"osm_id": [10, 11, 12, 13], "highway": ["primary"] * 4},
        geometry=[
            LineString([(0.0, 0.5), (0.75, 0.5)]),
            LineString([(0.75, 0.5), (1.25, 0.5), (1.75, 0.5)]),
            LineString([(1.75, 0.5), (2.0, 0.5)]),
            LineString([(1.25, 0.5), (1.25, 0.75)]),
        ],
        crs=4326,
    )


def _spatial_fetch():
    calls = []

    def fetch(bbox, buffer_deg=0.0):
        calls.append(bbox)
        w, s, e, n = bbox
        roads = _world_roads().cx[w:e, s:n].copy()
        roads.attrs["osm_timestamp"] = "2026-01-01T00:00:00Z"
        return roads

    return fetch, calls


def test_partial_overlap_only_downloads_missing_strip_and_deduplicates():
    fetch, calls = _spatial_fetch()
    fetch_or_cache_osm_roads((0, 0, 1, 1), "walking", fetch_fn=fetch)
    source = []
    expanded = fetch_or_cache_osm_roads(
        (0, 0, 2, 1), "walking", fetch_fn=fetch, source_out=source
    )
    assert calls == [(0, 0, 1, 1), (1, 0, 2, 1)]
    assert source == ["expanded"]
    assert expanded.osm_id.tolist() == [10, 11, 12, 13]
    assert expanded.geometry.iloc[1].equals(_world_roads().geometry.iloc[1])
    assert {p["osm_timestamp"] for p in expanded.attrs["osm_provenance"]} == {
        "2026-01-01T00:00:00Z"
    }

    # The combined coverage is reusable after a restart, even though no single
    # persisted rectangle covers the new request.
    clear_osm_cache()
    source.clear()
    reused = fetch_or_cache_osm_roads(
        (0, 0, 2, 1), "walking", fetch_fn=fetch, source_out=source
    )
    assert len(calls) == 2 and source == ["disk"]
    assert reused.equals(expanded)


def test_gap_between_cached_regions_is_downloaded_not_inferred_from_bounds():
    fetch, calls = _spatial_fetch()
    fetch_or_cache_osm_roads((0, 0, 0.75, 1), "walking", fetch_fn=fetch)
    fetch_or_cache_osm_roads((1.25, 0, 2, 1), "walking", fetch_fn=fetch)
    clear_osm_cache()
    out = fetch_or_cache_osm_roads((0, 0, 2, 1), "walking", fetch_fn=fetch)
    assert out is not None
    assert calls[-1] == (0.75, 0, 1.25, 1)
    assert len(calls) == 3


def test_expansion_around_cached_center_downloads_four_rectangles():
    from shapely.geometry import box
    from shapely.ops import unary_union

    fetch, calls = _spatial_fetch()
    inner = (0.5, 0.25, 1.5, 0.75)
    outer = (0, 0, 2, 1)
    fetch_or_cache_osm_roads(inner, "walking", fetch_fn=fetch)
    out = fetch_or_cache_osm_roads(outer, "walking", fetch_fn=fetch)
    assert out is not None and len(calls) == 5
    assert unary_union([box(*r) for r in calls[1:]]).equals(
        box(*outer).difference(box(*inner))
    )
    assert sum(box(*r).area for r in calls[1:]) == 1.5


def test_successful_empty_coverage_does_not_trigger_redownload():
    fetch, calls = _spatial_fetch()
    empty = fetch_or_cache_osm_roads((3, 0, 4, 1), "walking", fetch_fn=fetch)
    assert empty is not None and empty.empty
    clear_osm_cache()
    empty = fetch_or_cache_osm_roads((3.2, 0, 3.8, 1), "walking", fetch_fn=fetch)
    assert empty is not None and empty.empty
    assert len(calls) == 1


def test_failed_missing_region_never_returns_partial_roads():
    fetch, calls = _spatial_fetch()
    fetch_or_cache_osm_roads((0.5, 0.25, 1.5, 0.75), "walking", fetch_fn=fetch)

    def fail_second(bbox, buffer_deg=0):
        if bbox[0] >= 1.5:
            raise RuntimeError("offline")
        return fetch(bbox)

    source = []
    out = fetch_or_cache_osm_roads(
        (0, 0, 2, 1), "walking", fetch_fn=fail_second, source_out=source
    )
    assert out is None and source == ["incomplete"]
    # The first successful new rectangle survives the failure and a restart.
    clear_osm_cache()
    before = len(calls)
    out = fetch_or_cache_osm_roads((0, 0, 2, 1), "walking", fetch_fn=fetch)
    assert out is not None and len(calls) == before + 3


def test_small_outward_shift_is_not_a_false_rounded_key_hit():
    fetch, calls = _spatial_fetch()
    fetch_or_cache_osm_roads((0, 0, 1, 1), "walking", fetch_fn=fetch)
    fetch_or_cache_osm_roads((0, 0, 1.0001, 1), "walking", fetch_fn=fetch)
    assert calls == [(0, 0, 1, 1), (1, 0, 1.0001, 1)]


def test_different_mode_and_directed_schema_do_not_share_coverage():
    fetch, calls = _spatial_fetch()
    for mode in ("walking", "driving", "directed-driving"):
        fetch_or_cache_osm_roads((0, 0, 2, 1), mode, fetch_fn=fetch)
    assert len(calls) == 3


def test_expired_entry_is_refreshed_and_replaces_old_disk_entry(monkeypatch):
    import json
    from pathlib import Path

    from app.tools.space_time_prism.ppa_engine import osm_cache

    monkeypatch.setenv("STP_OSM_CACHE_MAX_AGE_DAYS", "1")
    now = 1_800_000_000
    monkeypatch.setattr(osm_cache.time, "time", lambda: now)
    fetch, calls = _spatial_fetch()
    bbox = (0, 0, 2, 1)
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    now += 86_401
    out = fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    assert len(calls) == 2 and out is not None
    index = json.loads((Path(osm_cache._cache_dir()) / "index.json").read_text())
    assert len(index) == 1
    clear_osm_cache()
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    assert len(calls) == 2


def test_disk_capacity_respects_limit(monkeypatch):
    from app.tools.space_time_prism.ppa_engine import osm_cache

    monkeypatch.setenv("STP_OSM_CACHE_MAX_MB", "0")
    fetch, calls = _spatial_fetch()
    bbox = (0, 0, 2, 1)
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    assert not list(osm_cache._cache_dir().glob("*.pkl"))
    # The live process still has the cache, but no data persists after restart.
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    assert len(calls) == 1
    clear_osm_cache()
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    assert len(calls) == 2


def test_corrupt_entry_does_not_establish_coverage():
    from app.tools.space_time_prism.ppa_engine import osm_cache

    fetch, calls = _spatial_fetch()
    bbox = (0, 0, 1, 1)
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    clear_osm_cache()
    next(osm_cache._cache_dir().glob("*.pkl")).write_bytes(b"corrupt")
    fetch_or_cache_osm_roads((0, 0, 2, 1), "walking", fetch_fn=fetch)
    assert calls[-1] == (0, 0, 2, 1)


def test_concurrent_processes_download_once(tmp_path):
    import os
    import subprocess
    import sys

    log = tmp_path / "calls.txt"
    script = """
import sys
import time

import geopandas as gpd
from shapely.geometry import LineString
from app.tools.space_time_prism.ppa_engine import fetch_or_cache_osm_roads

def fetch(bbox, buffer_deg=0):
    with open(sys.argv[1], "a") as fh:
        fh.write("download\\n")
    time.sleep(0.2)
    return gpd.GeoDataFrame({"osm_id": [1]}, geometry=[
        LineString([(0., 0.), (1., 1.)])], crs=4326)

assert fetch_or_cache_osm_roads((0, 0, 1, 1), "walking", fetch_fn=fetch) is not None
"""
    processes = [
        subprocess.Popen(
            [sys.executable, "-c", script, str(log)],
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        for _ in range(2)
    ]
    try:
        for proc in processes:
            _, stderr = proc.communicate(timeout=30)
            assert proc.returncode == 0, stderr.decode()
    finally:
        for proc in processes:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
    assert log.read_text().splitlines() == ["download"]


def test_cached_coverage_does_not_expire_by_default(monkeypatch):
    from app.tools.space_time_prism.ppa_engine import osm_cache

    monkeypatch.delenv("STP_OSM_CACHE_MAX_AGE_DAYS", raising=False)
    now = 1_800_000_000
    monkeypatch.setattr(osm_cache.time, "time", lambda: now)
    fetch, calls = _spatial_fetch()
    bbox = (0, 0, 1, 1)
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)

    now += 10 * 365 * 86400
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    clear_osm_cache()
    fetch_or_cache_osm_roads(bbox, "walking", fetch_fn=fetch)
    # Even a much later expansion reuses old coverage and fetches only the gap.
    fetch_or_cache_osm_roads((0, 0, 2, 1), "walking", fetch_fn=fetch)
    assert calls == [(0, 0, 1, 1), (1, 0, 2, 1)]
