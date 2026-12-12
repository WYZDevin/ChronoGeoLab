"""Local stdio tools. The host chooses the workspace and disclosure permissions."""

import argparse
import logging
import re
from functools import wraps
from pathlib import Path
from typing import Annotated, Any, Literal

from mcp.server.fastmcp import FastMCP, Image
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .client import Client
from .maps import Camera, Style
from .options import Cube, Density, Exposure, Prism, Quality, Trajectory
from .workspace import encode, identifier, safe_name

Offset = Annotated[int, Field(ge=0)]
Limit = Annotated[int, Field(ge=1, le=50)]
Method = Literal[
    "time_geography",
    "space_time_cube",
    "trajectory_quality",
    "dynamic_exposure",
    "stkde",
    "space_time_prism",
]


class Bindings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    gps: str | None = None
    environment: str | None = None
    roads: str | None = None
    area: str | None = None


def bounded(value):
    if len(encode(value)) > 8192:
        raise ValueError("Response exceeds 8 KiB. Request a smaller page or export the artifact.")
    return value


def receipt(run):
    return bounded(
        dict(
            run_id=run.id,
            method=run.manifest["method"],
            summary=run.summary,
            warnings=[str(w)[:300] for w in run.warnings[:5]],
            layers=run.layers,
            tables=run.tables,
            tool_version=run.manifest["tool_version"],
        )
    )


def create_server(client, *, inputs=None, allow_details=False, allow_export=False, allow_osm=False):
    server = FastMCP(
        "ChronoGeoLab",
        instructions=(
            "Inspect registered datasets first. Use dataset IDs, not raw features. "
            "Report units, warnings and both coverage denominators. "
            "An exposure integral describes ambient conditions, not absorbed dose. "
            "A style edit reuses a run. A scientific parameter change creates a new run."
        ),
    )

    def tool(fn):
        @wraps(fn)
        def guarded(*args, **kw):
            try:
                return fn(*args, **kw)
            except FileExistsError:
                raise ValueError("That name is already in use. Choose another name.") from None
            except ValidationError as exc:
                fields = [str(err["loc"][0]) for err in exc.errors() if err["loc"]]
                raise ValueError(
                    "Check these analysis parameters: " + ", ".join(fields[:8])
                ) from None
            except (OSError, KeyError):
                raise ValueError(
                    "Local data unavailable. Check dataset IDs and permissions."
                ) from None
            except (ValueError, RuntimeError) as exc:
                if fn.__name__ == "register_dataset":
                    raise ValueError(
                        "Check the authorized filename, fields, time unit, geometry and CRS."
                    ) from None
                # Raw backend diagnostics, browser launch traces and parsing errors may include local paths.
                if type(exc) in (ValueError, RuntimeError) and isinstance(exc.args[0], str):
                    msg = exc.args[0]
                    if len(msg) <= 240 and not any(char in msg for char in ("/", "\\", "\n")):
                        raise ValueError(msg) from None
                raise ValueError(
                    "Check the input types, options and local service availability."
                ) from None
            except Exception:
                raise ValueError(
                    "Operation failed. Check local dependencies and data in Python."
                ) from None

        return server.tool()(guarded)

    def authorize(method, params):
        if method == "space_time_prism" and params.get("use_osm") and not allow_osm:
            raise ValueError("Choose local roads. External OSM requests are disabled.")

    @tool
    def list_datasets(offset: Offset = 0, limit: Limit = 20) -> dict[str, Any]:
        """List local dataset IDs, roles and row counts without raw observations."""
        items = client.list_datasets()
        return bounded(
            {
                "total": len(items),
                "datasets": [
                    {k: d[k] for k in ("id", "name", "kind", "count")}
                    for d in items[offset : offset + limit]
                ],
            }
        )

    @tool
    def describe_dataset(dataset_id: str, offset: Offset = 0, limit: Limit = 32) -> dict[str, Any]:
        """Check WGS84 geometry roles and column types before choosing fields."""
        info = client.get_dataset(dataset_id).info
        info.pop("sha256")
        fields = list(info["fields"].items())
        return bounded(
            {**info, "fields": dict(fields[offset : offset + limit]), "field_count": len(fields)}
        )

    if inputs:
        folder = Path(inputs).resolve(strict=True)
        if not folder.is_dir():
            raise ValueError("Choose an input directory.")

        def permitted(path):
            return (
                path.is_file()
                and not path.is_symlink()
                and path.resolve().parent == folder
                and path.suffix.lower() in {".csv", ".geojson"}
            )

        @tool
        def list_inputs(offset: Offset = 0, limit: Limit = 20) -> dict[str, Any]:
            """List eligible files in the input directory shared by the operator."""
            names = sorted(f.name for f in folder.iterdir() if permitted(f))
            return bounded({"total": len(names), "files": names[offset : offset + limit]})

        @tool
        def register_dataset(
            filename: str,
            kind: Literal["trajectory", "environment", "geometry"],
            time: str | None = None,
            person: str | None = None,
            hour: str | None = None,
            longitude: str | None = None,
            latitude: str | None = None,
            crs: str | None = None,
            time_unit: Literal["s", "ms"] | None = None,
        ) -> dict[str, Any]:
            """Register an authorized CSV or GeoJSON. For CSV give coordinate fields and CRS."""
            if filename != Path(filename).name or not permitted(folder / filename):
                raise ValueError("Choose a file from list_inputs.")
            params = dict(
                source=folder / filename,
                name=filename,
                longitude=longitude,
                latitude=latitude,
                crs=crs,
            )
            if kind == "trajectory":
                if not time:
                    raise ValueError("Supply a time column.")
                data = client.trajectory(**params, time=time, person=person, time_unit=time_unit)
            elif kind == "environment":
                data = client.environment(**params, timestamp=time, hour=hour, time_unit=time_unit)
            else:
                data = client.dataset(**params)
            return {"dataset_id": data.id, "count": data.info["count"]}

    @tool
    def time_geography(
        gps: str, options: Trajectory | None = None, area: str | None = None
    ) -> dict[str, Any]:
        """Create 3D trajectories and optional stays. The time window uses minutes."""
        return receipt(
            client.time_geography(gps, area=area, **(options or Trajectory()).model_dump())
        )

    @tool
    def trajectory_quality(gps: str, options: Quality | None = None) -> dict[str, Any]:
        """Inspect 0-100 time coverage and gap scenarios before reconstructing paths."""
        return receipt(client.trajectory_quality(gps, **(options or Quality()).model_dump()))

    @tool
    def dynamic_exposure(
        gps: str, environment: str, options: Exposure, area: str | None = None
    ) -> dict[str, Any]:
        """Integrate a named hourly indicator over a path. Report matched and planned coverage."""
        return receipt(client.dynamic_exposure(gps, environment, area=area, **options.model_dump()))

    @tool
    def space_time_cube(
        gps: str, options: Cube | None = None, area: str | None = None
    ) -> dict[str, Any]:
        """Build a point count, person-minute or distinct-individual space-time cube."""
        return receipt(client.space_time_cube(gps, area=area, **(options or Cube()).model_dump()))

    @tool
    def stkde(gps: str, options: Density | None = None, area: str | None = None) -> dict[str, Any]:
        """Estimate space-time density by slice, optionally with a ground projection."""
        return receipt(client.stkde(gps, area=area, **(options or Density()).model_dump()))

    @tool
    def space_time_prism(
        options: Prism, roads: str | None = None, gps: str | None = None, area: str | None = None
    ) -> dict[str, Any]:
        """Analyze reachable roads between timed anchors. Prefer a registered local network."""
        authorize("space_time_prism", options.model_dump())
        return receipt(
            client.space_time_prism(roads=roads, gps=gps, area=area, **options.model_dump())
        )

    @tool
    def list_results(
        kind: Literal["runs", "maps"] = "runs", offset: Offset = 0, limit: Limit = 20
    ) -> dict[str, Any]:
        """Find saved runs or map IDs and revisions, including after a server restart."""
        if kind == "runs":
            items = [
                {k: item[k] for k in ("id", "method", "created")} for item in client.list_runs()
            ]
        else:
            items = [{k: item[k] for k in ("id", "revision")} for item in client.list_maps()]
        return bounded({"total": len(items), kind: items[offset : offset + limit]})

    @tool
    def get_result(
        run_id: str, table: str | None = None, offset: Offset = 0, limit: Limit = 10
    ) -> dict[str, Any]:
        """Read a summary or, with permission, a bounded table page excluding timelines."""
        run = client.get_run(run_id)
        if not table:
            return receipt(run)
        if not allow_details:
            raise ValueError("Individual detail is disabled by the workspace operator.")
        rows = run.content(table, True)
        return bounded(
            {
                "total": len(rows),
                "rows": [
                    {k: v for k, v in row.items() if k != "timeline"}
                    for row in rows[offset : offset + limit]
                ],
            }
        )

    @tool
    def list_presets() -> dict[str, Any]:
        """List reusable local parameter presets."""
        return bounded({"names": client.list_presets()})

    @tool
    def save_preset(run_id: str, name: str) -> dict[str, Any]:
        """Save this run's settings under a new name, without the input bindings."""
        client.get_run(run_id).save_preset(name)
        return {"name": name}

    @tool
    def run_preset(name: str, inputs: Bindings, overrides: dict | None = None) -> dict[str, Any]:
        """Apply saved settings to explicit dataset IDs with optional parameter changes."""
        preset = client.workspace.read("preset_" + safe_name(name), "preset")
        if set(overrides or {}) - set(preset["parameters"]):
            raise ValueError("Only override saved parameters. Supply dataset IDs in inputs.")
        params = {**preset["parameters"], **(overrides or {})}
        authorize(preset["method"], params)
        return receipt(client.run(preset["method"], **inputs.model_dump(), **params))

    @tool
    def compare_runs(
        run_id: str, variants: Annotated[list[dict], Field(min_length=1, max_length=10)]
    ) -> dict[str, Any]:
        """Rerun settings on the original data, e.g. [{"max_gap_minutes":5},{"max_gap_minutes":30}]."""
        source = client.get_run(run_id).manifest
        runs = []
        for variant in variants:
            if set(variant) - set(source["parameters"]):
                raise ValueError("Only change analysis parameters.")
            authorize(source["method"], {**source["parameters"], **variant})
            run = client.replay(run_id, **variant)
            s = run.summary
            runs.append(
                {
                    "run_id": run.id,
                    "changes": variant,
                    "counts": s["counts"],
                    "quality_index": s.get("quality", {}).get("qualityIndex"),
                    "mean": s.get("exposure", {}).get("mean"),
                    "coverage": s.get("exposure", {}).get("coverage"),
                    "matched_share_of_plan": s.get("exposure", {}).get("matchedShareOfPlan"),
                    "unit": s.get("exposure", {}).get("unit"),
                    "warnings": [w[:100] for w in run.warnings[:2]],
                }
            )
        return bounded({"runs": runs})

    def map_result(view):
        return {"map_id": view.id, "revision": view.revision, "layers": len(view.spec["layers"])}

    @tool
    def create_map(
        run_id: str | None = None,
        dataset_id: str | None = None,
        layer: str | None = None,
        style: Style | None = None,
        camera: Camera | None = None,
        append_to_map: str | None = None,
        revision: int | None = None,
    ) -> dict[str, Any]:
        """Map a run or dataset, optionally over an existing map at its current revision. Select a named layer to exclude other layers."""
        if bool(run_id) == bool(dataset_id):
            raise ValueError("Supply exactly one run_id or dataset_id.")
        kwargs = style.model_dump(exclude_none=True) if style else {}
        view = client.get_map(append_to_map) if append_to_map else client.map()
        if append_to_map and view.revision != revision:
            raise ValueError("Stale map revision.")
        if run_id:
            view.add_run(client.get_run(run_id), layer, **kwargs)
        else:
            view.add_layer(dataset_id, **kwargs)
        if camera:
            view.update(camera=camera.model_dump(exclude_none=True))
        return map_result(view)

    @tool
    def update_map(
        map_id: str,
        revision: int,
        index: Offset = 0,
        style: Style | None = None,
        camera: Camera | None = None,
    ) -> dict[str, Any]:
        """Change palette, opacity, numeric field, minimum, view or time slice without rerunning."""
        view = client.get_map(map_id)
        if view.revision != revision:
            raise ValueError("Stale map revision.")
        patch = style.model_dump(exclude_unset=True) if style else {}
        return map_result(
            view.update(
                index, camera=camera.model_dump(exclude_unset=True) if camera else {}, **patch
            )
        )

    if allow_export:

        def export_path(ext):
            directory = client.workspace.root / "exports"
            if directory.is_symlink():
                raise ValueError("Invalid export directory.")
            directory.mkdir(exist_ok=True, mode=0o700)
            return directory / (identifier("artifact") + "." + ext)

        @tool
        def export_result(
            format: Literal["html", "png", "csv", "geojson", "python"],
            run_id: str | None = None,
            map_id: str | None = None,
            name: str | None = None,
        ) -> dict[str, Any]:
            """Write a new local artifact. HTML includes embedded features. Select a table/layer by name."""
            path = export_path("py" if format == "python" else format)
            if format in ("html", "png"):
                if not map_id:
                    raise ValueError("Supply a map_id.")
                view = client.get_map(map_id)
                if format == "png":
                    view.save_png(path)
                else:
                    view.save_html(path)
            else:
                if not run_id:
                    raise ValueError("Supply a run_id.")
                run = client.get_run(run_id)
                if format == "python":
                    path.write_text(run.python(), encoding="utf8")
                elif format == "csv":
                    run.table(name or "people").to_csv(path, index=False)
                else:
                    path.write_bytes(encode(run.content(name or run.layers[0])))
            return {
                "artifact": str(path.relative_to(client.workspace.root)),
                **({"uri": f"chronogeolab://artifacts/{path.name}"} if allow_details else {}),
                "bytes": path.stat().st_size,
                "scope": "local file, may include individual records"
                if format != "png"
                else "local map image",
            }

        if allow_details:

            @server.resource("chronogeolab://artifacts/{filename}")
            def read_artifact(filename: str) -> bytes:
                """Read an explicitly authorized small local artifact by its generated filename."""
                if not re.fullmatch(
                    r"artifact_[0-9a-f]{32}\.(?:html|png|py|csv|geojson)", filename
                ):
                    raise ValueError("Use a filename from export_result.")
                folder = client.workspace.root / "exports"
                path = folder / filename
                if folder.is_symlink() or path.is_symlink() or not path.is_file():
                    raise ValueError("Unknown artifact.")
                if path.stat().st_size > 2_000_000:
                    raise ValueError("Open this large artifact locally.")
                return path.read_bytes()

            @tool
            def preview_map(map_id: str) -> Image:
                """Send a rendered PNG preview of the map to the model. May show locations."""
                path = export_path("png")
                client.get_map(map_id).save_png(path, width=880, height=560)
                return Image(path=path)

    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, required=True)
    parser.add_argument("--api-base")
    parser.add_argument("--inputs", type=Path, help="Allow registration from this local directory.")
    parser.add_argument("--allow-details", action="store_true")
    parser.add_argument("--allow-export", action="store_true")
    parser.add_argument("--allow-osm", action="store_true")
    args = vars(parser.parse_args())
    logging.getLogger("mcp").setLevel(logging.WARNING)
    client = Client(workspace=args.pop("workspace"), api_base=args.pop("api_base"))
    create_server(client, **args).run(transport="stdio")


if __name__ == "__main__":
    main()
