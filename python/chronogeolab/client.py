"""The public client uses the same stateless HTTP endpoint as the studio."""

from __future__ import annotations

import os
from datetime import UTC, datetime

import pandas as pd
import requests

from .exposure import match_exposure
from .options import METHODS
from .workspace import (
    Dataset,
    Run,
    Workspace,
    digest,
    encode,
    identifier,
    read_frame,
    require_fields,
    safe_name,
    timestamps,
    to_collection,
    write_new,
)


def layer_name(tool, feature):
    props = feature["properties"]
    kind = props.get("_dataset_type")
    if props.get("ground_projection") or kind == "time-geography-trajectory-2d":
        return "ground"
    if kind == "stay-point":
        return "stays"
    if tool == "space-time-prism":
        return "anchors" if props.get("anchor_role") else "network"
    if kind == "time-geography-trajectory" or feature["geometry"]["type"] == "LineString":
        return "trajectory"
    return "density" if tool == "stkde" else "cubes"


class Client:
    def __init__(self, workspace=".", api_base=None, *, timeout=180):
        self.workspace = Workspace(workspace)
        self.api_base = (
            api_base or os.getenv("CHRONOGEOLAB_API", "http://127.0.0.1:8000/api/v1")
        ).rstrip("/")
        self.timeout = timeout

    def _register(self, frame, kind, name, **roles):
        if name is not None and (not isinstance(name, str) or not 1 <= len(name) <= 100):
            raise ValueError("Supply a short dataset label.")
        if kind in ("trajectory", "environment") and not frame.geom_type.eq("Point").all():
            raise ValueError("Trajectory and environmental data must contain points.")
        raw = encode(to_collection(frame))
        key = identifier("ds")
        meta = {
            "version": 1,
            "id": key,
            "kind": kind,
            "name": name or kind,
            "count": len(frame),
            "sha256": digest(raw),
            "crs": "EPSG:4326",
            "source_crs": str(frame.crs),
            "fields": {str(k): str(v) for k, v in frame.dtypes.items() if k != frame.geometry.name},
            "roles": roles,
        }
        write_new(self.workspace.path(key, ".geojson"), raw)
        self.workspace.save(key, meta)
        return Dataset(self.workspace, key)

    def trajectory(
        self,
        source,
        *,
        time,
        person=None,
        longitude=None,
        latitude=None,
        time_unit=None,
        crs=None,
        name=None,
    ):
        frame = read_frame(source, longitude=longitude, latitude=latitude, person=person, crs=crs)
        require_fields(frame, time, person)
        if person == time:
            raise ValueError("Use separate time and person fields.")
        frame[time] = timestamps(frame[time], time_unit)
        return self._register(
            frame, "trajectory", name, time=time, person=person, time_unit=time_unit
        )

    def environment(
        self,
        source,
        *,
        timestamp=None,
        hour=None,
        time_unit=None,
        longitude=None,
        latitude=None,
        crs=None,
        name=None,
    ):
        frame = read_frame(source, longitude=longitude, latitude=latitude, crs=crs)
        if timestamp is None and hour is None:
            timestamp = "timestamp" if "timestamp" in frame else None
            hour = "hour" if "hour" in frame else None
        if not timestamp and not hour:
            raise ValueError("Select an hourly profile or a timestamp column.")
        require_fields(frame, timestamp, hour)
        if timestamp:
            if hour and hour == timestamp:
                raise ValueError("Choose separate timestamp and hour fields.")
            dated = timestamps(frame[timestamp], time_unit, allow_empty=bool(hour))
            # An invalid dated row must never turn into a repeating daily observation.
            if hour:
                invalid = frame[timestamp].notna() & frame[timestamp].ne("") & dated.isna()
                frame.loc[invalid, hour] = None
            frame["timestamp"] = dated
        elif "timestamp" in frame:
            frame = frame.drop(columns="timestamp")
        if hour:
            frame["hour"] = frame[hour]
        elif "hour" in frame:
            frame = frame.drop(columns="hour")
        return self._register(
            frame, "environment", name, timestamp=timestamp, hour=hour, time_unit=time_unit
        )

    def dataset(self, source, *, name=None, crs=None, longitude=None, latitude=None):
        frame = read_frame(source, crs=crs, longitude=longitude, latitude=latitude)
        return self._register(frame, "geometry", name)

    def list_datasets(self):
        return list(self.workspace.list("ds"))

    def get_dataset(self, key):
        if isinstance(key, Dataset):
            if key.workspace.root != self.workspace.root:
                raise ValueError("Dataset belongs to another workspace.")
            return key
        return Dataset(self.workspace, self.workspace.read(key, "ds")["id"])

    def list_runs(self):
        return sorted(self.workspace.list("run"), key=lambda r: r["created"], reverse=True)

    def list_maps(self):
        return list(self.workspace.list("map"))

    def get_run(self, run_id):
        return Run(self, run_id)

    def map(self):
        from .maps import Map

        return Map(self)

    def get_map(self, key):
        from .maps import Map

        return Map(self, self.workspace.read(key, "map"))

    def _execute(self, tool, body):
        try:
            res = requests.post(
                f"{self.api_base}/tools/{tool}/execute",
                json=body,
                timeout=self.timeout,
                allow_redirects=False,
            )
        except requests.RequestException as exc:
            raise RuntimeError(
                "Cannot reach the ChronoGeoLab analysis server. Check api_base."
            ) from exc
        try:
            result = res.json()
        except ValueError as exc:
            raise RuntimeError(
                f"Expected JSON from the analysis server (HTTP {res.status_code})."
            ) from exc
        if not isinstance(result, dict):
            raise RuntimeError("Invalid analysis response. Check api_base.")
        if res.status_code != 200 or not result.get("success"):
            raise ValueError(result.get("error") or f"Analysis failed (HTTP {res.status_code}).")
        return result

    def time_geography(self, gps, **options):
        return self.run("time_geography", gps=gps, **options)

    def stkde(self, gps, **options):
        return self.run("stkde", gps=gps, **options)

    def space_time_cube(self, gps, **options):
        return self.run("space_time_cube", gps=gps, **options)

    def dynamic_exposure(self, gps, environment, *, indicator, **options):
        return self.run(
            "dynamic_exposure", gps=gps, environment=environment, indicator=indicator, **options
        )

    def trajectory_quality(self, gps, **options):
        return self.run("trajectory_quality", gps=gps, **options)

    def space_time_prism(self, *, start, end, roads=None, gps=None, **options):
        return self.run("space_time_prism", start=start, end=end, roads=roads, gps=gps, **options)

    def run(self, method, *, gps=None, environment=None, roads=None, area=None, **parameters):
        if method not in METHODS:
            raise ValueError(f"Choose an analysis from {list(METHODS)}.")
        tool, model = METHODS[method]
        settings = model.model_validate(parameters)
        opts = settings.wire()
        inputs = {
            role: self.get_dataset(value)
            for role, value in dict(
                gps=gps, environment=environment, roads=roads, area=area
            ).items()
            if value is not None
        }
        if (method == "dynamic_exposure") != ("environment" in inputs):
            raise ValueError("Dynamic exposure requires an environmental dataset.")
        if method == "space_time_prism":
            if (roads is not None) == settings.use_osm:
                raise ValueError("Choose one road dataset or explicitly enable use_osm.")
        elif "gps" not in inputs or roads is not None:
            raise ValueError("This tool requires a GPS dataset and no road network.")
        body = {"options": opts, "sourceDatasetIds": [v.id for v in inputs.values()]}
        if method == "space_time_prism":
            opts["autoDownloadOSM"] = settings.use_osm
        if gps is not None:
            src = inputs["gps"]
            info = src.info
            if info["kind"] != "trajectory":
                raise ValueError("Register this dataset as a trajectory first.")
            roles = info["roles"]
            if roles["person"] and method != "space_time_prism":
                opts["userIdField"] = roles["person"]
            if opts.get("alignUserTime") and not roles["person"]:
                raise ValueError("Time alignment requires a person field.")
            for key in ("trackIdField", "stayField"):
                if opts.get(key) and opts[key] not in info["fields"]:
                    raise ValueError(f"Missing field for {key}.")
            body.update(data=src.collection(), attributes={"time": roles["time"]})
        if area is not None:
            shape = inputs["area"].collection()
            if not all(
                f["geometry"]["type"] in ("Polygon", "MultiPolygon") for f in shape["features"]
            ):
                raise ValueError("The research area must contain polygons.")
            if method == "trajectory_quality":
                raise ValueError("Quality preview covers the full path. Omit the area.")
            body["researchArea"] = shape
        if roads is not None:
            network = inputs["roads"].collection()
            if not all(
                f["geometry"]["type"] in ("LineString", "MultiLineString")
                for f in network["features"]
            ):
                raise ValueError("A road network must contain lines.")
            opts["roadNetworkData"] = network
        if environment is not None:
            env = inputs["environment"]
            if env.info["kind"] != "environment" or settings.indicator not in env.info["fields"]:
                raise ValueError("Select an indicator from a registered environmental dataset.")
            plan = self._execute(tool, body)["runMeta"].get("exposurePlan")
            if not plan:
                raise RuntimeError("The server did not return an exposure plan. Check its version.")
            body["exposureSamples"] = match_exposure(plan, env.collection(), settings.indicator)
        result = self._execute(tool, body)
        return self._save(method, settings, inputs, result)

    def _save(self, method, settings, inputs, result):
        tool = METHODS[method][0]
        meta = result["runMeta"]
        key = identifier("run")
        layers = {}
        tables = {}
        summary = {"input_count": meta["summary"]["inputCount"]}
        for collection in result["outputs"]:
            features = collection["features"]
            if not features:
                continue
            name = layer_name(tool, features[0])
            layers.setdefault(name, {"type": "FeatureCollection", "features": []})[
                "features"
            ].extend(features)
        summary["counts"] = {k: len(v["features"]) for k, v in layers.items()}
        quality = meta.get("trajectoryQuality")
        if quality:
            summary["quality"] = quality["total"]
            tables["quality"] = quality["people"]
        exposure = meta.get("dynamicExposure")
        if method == "dynamic_exposure" and not exposure:
            raise RuntimeError("The server did not return exposure results.")
        if exposure:
            summary["exposure"] = {
                k: v for k, v in exposure.items() if k not in ("people", "total")
            }
            summary["exposure"].update(exposure["total"])
            summary["participants"] = len(exposure["people"])
            tables["people"] = exposure["people"]
        if method == "space_time_prism":
            summary["road_source"] = "osm" if settings.use_osm else inputs["roads"].id
        if "anchors" in layers:
            props = layers["anchors"]["features"][0]["properties"]
            summary["prism"] = {
                k: props[k]
                for k in (
                    "total_budget_sec",
                    "network_length_m",
                    "shortest_path_sec",
                    "max_activity_sec",
                    "speed_mode",
                    "time_slices",
                )
                if k in props
            }
        manifest = {
            "version": 1,
            "id": key,
            "method": method,
            "tool": tool,
            "tool_version": meta["toolVersion"],
            "client_version": "0.1.0",
            "created": datetime.now(UTC).isoformat(),
            "inputs": {k: v.id for k, v in inputs.items()},
            "fingerprints": {k: v.info["sha256"] for k, v in inputs.items()},
            "parameters": settings.model_dump(),
            "summary": summary,
            "warnings": meta.get("warnings", []),
        }
        for name, objects, suffix in [("layers", layers, ".geojson"), ("tables", tables, ".table")]:
            manifest[name] = {}
            for label, obj in objects.items():
                raw = encode(obj)
                manifest[name][label] = digest(raw)
                write_new(self.workspace.path(key + "-" + label, suffix), raw)
        self.workspace.save(key, manifest)
        return self.get_run(key)

    def replay(self, key, **changes):
        old = self.get_run(key).manifest
        for role, source in old["inputs"].items():
            if self.get_dataset(source).info["sha256"] != old["fingerprints"][role]:
                raise ValueError("STALE_RUN_INPUT: source fingerprint changed.")
        return self.run(old["method"], **{**old["parameters"], **old["inputs"], **changes})

    def save_preset(self, name, method, parameters, *, replace=False):
        if method not in METHODS:
            raise ValueError("Unknown analysis.")
        opts = METHODS[method][1].model_validate(parameters)
        key = "preset_" + safe_name(name)
        self.workspace.save(
            key,
            {"version": 1, "id": key, "method": method, "parameters": opts.model_dump()},
            replace=replace,
        )

    def list_presets(self):
        return [p["id"].removeprefix("preset_") for p in self.workspace.list("preset")]

    def run_preset(self, name, **bindings):
        preset = self.workspace.read("preset_" + safe_name(name), "preset")
        return self.run(preset["method"], **{**preset["parameters"], **bindings})

    def batch(self, method, variants, **shared):
        """Run one independent analysis per variant, preserving input order."""
        return [self.run(method, **{**shared, **variant}) for variant in variants]

    def compare(self, runs):
        return pd.json_normalize(
            [
                {
                    "run_id": r.id,
                    "method": r.manifest["method"],
                    "settings": r.manifest["parameters"],
                    **r.summary,
                }
                for r in runs
            ]
        )
