"""Small offline calculations to exercise native libraries inside the bundle."""

import json
import time
from math import isclose
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def check_window(window, ready):
    """Check the actual React workspace in the native browser, then exit."""
    try:
        if window.events.loaded.wait(45):
            for _ in range(60):
                if window.evaluate_js(
                    "Boolean(document.querySelector('#root main.workspace-content')"
                    " && document.querySelector('header.workspace-header button'))"
                ):
                    ready.set()
                    return
                time.sleep(0.25)
    finally:
        window.destroy()


def check_assistant(url):
    root = f"{url}/api/v1/assistant"
    with urlopen(f"{root}/capabilities?provider=openrouter", timeout=15) as response:
        capabilities = json.load(response)
    if capabilities.get("enabled") is False and capabilities.get("reason") == "disabled":
        return
    assert capabilities["provider"] == "openrouter.ai"
    if capabilities["requiresToken"]:
        return
    request = Request(
        f"{root}/plan",
        data=b"{}",
        headers={
            "Origin": url,
            "Content-Type": "application/json",
            "X-Assistant-Target": capabilities["target"],
        },
    )
    try:
        urlopen(request, timeout=15).close()
    except HTTPError as error:
        with error:
            assert error.code == 422 and json.load(error)["code"] == "openrouter_key"
    else:
        raise RuntimeError("Assistant unexpectedly accepted a request without an API key.")


def _check_polygon_exposure(url, outputs):
    # The test road and its two anchors are inside the sample's central zone.
    with urlopen(f"{url}/examples/polygon-exposure.geojson", timeout=15) as response:
        environment = json.load(response)
    payload = {
        "kind": "prism",
        "track": {
            "type": "FeatureCollection",
            "features": [feature for layer in outputs for feature in layer["features"]],
        },
        "environment": environment,
        "indicator": "pm25",
        "averaging": "arithmetic",
    }
    request = Request(
        f"{url}/api/v1/exposure/polygons",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urlopen(request, timeout=60) as response:
        report = json.load(response)
    rows = report.get("rows", [])
    expected = {
        ("network", "pdt", None), ("network", "length", None),
        ("slice", "uniform", 0), ("slice", "uniform", 1),
    }
    if (
        not report.get("success")
        or {(r["scope"], r["weight"], r.get("slice")) for r in rows} != expected
        or not all(isclose(r["exposure"] or 0, 40) and isclose(r["coverage"] or 0, 1) for r in rows)
    ):
        raise RuntimeError(f"Bundled polygon exposure failed: {report}")


def check_analysis(url):
    points = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [lng, lat]},
                "properties": {"timestamp": timestamp},
            }
            for lng, lat, timestamp in (
                (-122.4194, 37.7749, "2025-01-15T10:00:00Z"),
                (-122.4094, 37.7849, "2025-01-15T10:05:00Z"),
                (-122.3994, 37.7949, "2025-01-15T10:10:00Z"),
            )
        ],
    }
    for tool in ("time-geography", "space-time-cube", "stkde", "space-time-prism"):
        payload = {"data": points, "attributes": {"time": "timestamp"}}
        if tool == "space-time-prism":
            payload = {"options": {
                "prismMode": "network-hull",
                "_anchorA": {"lng": -79.38, "lat": 43.65, "timestamp": "2025-01-01T10:00:00Z"},
                "_anchorB": {"lng": -79.379, "lat": 43.65, "timestamp": "2025-01-01T10:08:00Z"},
                "speedMode": "walking", "timeSlices": 2,
                "roadNetworkData": {"type": "FeatureCollection", "features": [{
                    "type": "Feature", "properties": {"highway": "residential"},
                    "geometry": {
                        "type": "LineString", "coordinates": [[-79.38, 43.65], [-79.379, 43.65]],
                    },
                }]},
            }}
        request = Request(
            f"{url}/api/v1/tools/{tool}/execute",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(request, timeout=60) as response:
            result = json.load(response)
        if not result.get("success") or not any(
            output.get("features") for output in result.get("outputs", [])
        ):
            raise RuntimeError(f"Bundled analysis failed: {tool}: {result}")
        if tool == "space-time-prism":
            _check_polygon_exposure(url, result["outputs"])
