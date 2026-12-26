"""Coordinate utilities and OpenStreetMap road downloads."""

import json
import time

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
from shapely.geometry import LineString


def _auto_utm_crs(lon: float, lat: float) -> str:
    zone = int((lon + 180) / 6) % 60 + 1
    return f"EPSG:{32600 + zone if lat >= 0 else 32700 + zone}"


def _parse_timestamps(gdf: gpd.GeoDataFrame, time_field: str) -> np.ndarray:
    """Parse the time field into epoch-millisecond int64 array.

    gdf columns:
        <time_field> : str | numeric    numeric treated as Unix-s when abs < 1e12,
                                        else Unix-ms; strings via pandas (ISO-8601, etc.)

    Same logic as time_geography.py.
    """
    col = gdf[time_field]
    if pd.api.types.is_numeric_dtype(col):
        sample = float(col.dropna().iloc[0]) if len(col.dropna()) else 0
        if abs(sample) < 1e12:
            series = pd.to_datetime(col, unit="s")
        else:
            series = pd.to_datetime(col, unit="ms")
    else:
        # format="mixed" infers per element — real-world exports mix string
        # formats within one file, and bare pd.to_datetime infers the format
        # from the first row only, then raises on the rest.
        series = pd.to_datetime(col, format="mixed")
    if hasattr(series.dt, "tz") and series.dt.tz is not None:
        series = series.dt.tz_localize(None)
    return (series.astype("datetime64[ms]").astype(np.int64)).values


_OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.osm.ch/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

# Overpass etiquette: a descriptive User-Agent with contact info gets far fewer
# 403/429 rejections than a generic one.
_OVERPASS_HEADERS = {
    "User-Agent": "chronogeolab/1.0 (academic research; contact: hanlin.zhou@uconn.edu)",
    "Accept": "application/json",
}
# Per-mirror retries for transient failures (429 rate-limit, 5xx, timeouts).
_OVERPASS_RETRIES = 2
# Status codes worth retrying the *same* mirror after a backoff.
_RETRYABLE_STATUS = frozenset({429, 500, 502, 503, 504})


class CoverageLimit(ValueError):
    def __init__(self, reason: str):
        super().__init__(
            f"Adaptive road coverage is incomplete ({reason}). "
            "Choose a custom research area or supply a smaller road network."
        )


class DownloadBudget:
    """One adaptive request, including retries. Count uncompressed bytes before JSON parsing."""

    def __init__(self):
        self.remaining = 512 * 1024**2
        self.deadline = time.monotonic() + 300

    def seconds_left(self) -> float:
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise CoverageLimit("time limit reached")
        return left

    def read(self, response):
        data = bytearray()
        for chunk in response.iter_content(64 * 1024):
            self.seconds_left()
            self.remaining -= len(chunk)
            if self.remaining < 0 or len(data) + len(chunk) > 192 * 1024**2:
                raise CoverageLimit("download size limit reached")
            data.extend(chunk)
        return json.loads(data)

# Base Overpass filters. Directed motorized requests also include local and
# service streets so the graph can reach both snapped anchors.
_DOWNLOAD_HIGHWAYS: dict[str, tuple[str, ...]] = {
    "driving": (
        "motorway", "motorway_link", "trunk", "trunk_link", "primary",
        "primary_link", "secondary", "secondary_link", "tertiary",
        "tertiary_link", "unclassified",
    ),
    "transit": (
        "motorway", "trunk", "primary", "secondary", "tertiary",
        "primary_link", "secondary_link", "tertiary_link", "unclassified",
        "residential",
    ),
}


def _fetch_osm_roads(
    bbox_wgs84: tuple[float, float, float, float],
    buffer_deg: float = 0.005,
    mode: str | None = None,
    *,
    additional_bboxes: tuple[tuple[float, float, float, float], ...] = (),
    budget: DownloadBudget | None = None,
) -> gpd.GeoDataFrame:
    """Download road network from OSM Overpass API for the given WGS-84 bbox.

    bbox_wgs84 : (minx, miny, maxx, maxy)
    buffer_deg : padding added to each side before querying (≈ 500 m at mid-latitudes)
    mode       : travel mode; restricts which highway classes are fetched
                 (see ``_DOWNLOAD_HIGHWAYS``). ``None`` fetches all highways.
    additional_bboxes : other uncovered rectangles to query in the same request.

    Tries multiple Overpass mirrors, each with a short retry/backoff for transient
    errors (429/5xx/timeouts); raises RuntimeError only if every mirror fails.
    Returns a GeoDataFrame of LineString roads in EPSG:4326 (possibly empty).
    """
    # Directed requests require access, speed and direction tags in the cached roads.
    directed = (mode or "").startswith("directed-")
    classes = _DOWNLOAD_HIGHWAYS.get(mode or "")
    if mode in ("directed-driving", "directed-transit"):
        classes = (*_DOWNLOAD_HIGHWAYS["driving"], "residential", "service", "living_street")
    hw_selector = f'["highway"~"^({"|".join(classes)})$"]' if classes else '["highway"]'
    clauses = []
    for west, south, east, north in (bbox_wgs84, *additional_bboxes):
        clauses.append(
            f"way{hw_selector}({south - buffer_deg},{west - buffer_deg},"
            f"{north + buffer_deg},{east + buffer_deg});"
        )
    query = f'[out:json][timeout:90];({"".join(clauses)});out body;>;out skel qt;'

    last_exc: Exception | None = None
    data = None
    for url in _OVERPASS_URLS:
        for attempt in range(_OVERPASS_RETRIES):
            try:
                if budget is not None:
                    with requests.post(
                        url, data={"data": query}, headers=_OVERPASS_HEADERS,
                        timeout=min(120, budget.seconds_left()), stream=True,
                    ) as resp:
                        resp.raise_for_status()
                        reply = budget.read(resp)
                else:
                    resp = requests.post(
                        url, data={"data": query}, headers=_OVERPASS_HEADERS, timeout=120
                    )
                    resp.raise_for_status()
                    reply = resp.json()
                # Overpass can respond HTTP 200 with a runtime error and a
                # partial result. Such a reply must never establish coverage.
                if not isinstance(reply.get("elements"), list) or reply.get("remark"):
                    last_exc = RuntimeError(reply.get("remark", "Invalid Overpass response"))
                    break
                data = reply
                break  # success on this mirror
            except CoverageLimit:
                raise
            except requests.exceptions.HTTPError as exc:
                last_exc = exc
                status = exc.response.status_code if exc.response is not None else None
                # Retry the same mirror only for transient server-side codes;
                # for 403/404 etc. move on to the next mirror immediately.
                if status in _RETRYABLE_STATUS and attempt + 1 < _OVERPASS_RETRIES:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                break
            except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as exc:
                last_exc = exc
                if attempt + 1 < _OVERPASS_RETRIES:
                    time.sleep(1.5 * (attempt + 1))
                    continue
                break
            except Exception as exc:
                raise RuntimeError(f"OSM auto-fetch failed: {exc}") from exc
        if data is not None:
            break
    if data is None:
        raise RuntimeError(
            f"All Overpass API mirrors failed. Last error: {last_exc}. "
            "Try again later or load a road network dataset manually."
        )

    # Index nodes by id
    nodes: dict[int, tuple[float, float]] = {
        e["id"]: (e["lon"], e["lat"])
        for e in data.get("elements", [])
        if e["type"] == "node"
    }

    rows: list[dict] = []
    for e in data.get("elements", []):
        if e["type"] != "way":
            continue
        refs = e.get("nodes", [])
        if any(nid not in nodes for nid in refs):
            raise RuntimeError("Incomplete Overpass response: missing way nodes")
        coords = [nodes[nid] for nid in refs]
        if len(coords) < 2:
            raise RuntimeError("Incomplete Overpass response: invalid way")
        tags = e.get("tags", {})
        rows.append({
            "geometry": LineString(coords),
            "highway": tags.get("highway", ""),
            "maxspeed": tags.get("maxspeed", ""),
            "name": tags.get("name", ""),
            "osm_id": e["id"],
            **({key: tags.get(key, "") for key in (
                "oneway", "oneway:bicycle", "oneway:foot", "junction", "access",
                "motor_vehicle", "vehicle", "bicycle", "foot", "bus",
                "maxspeed:forward", "maxspeed:backward",
            )} if directed else {}),
        })

    roads = (gpd.GeoDataFrame(rows, crs="EPSG:4326") if rows
             else gpd.GeoDataFrame(geometry=[], crs="EPSG:4326"))
    roads.attrs["osm_timestamp"] = data.get("osm3s", {}).get("timestamp_osm_base")
    return roads
