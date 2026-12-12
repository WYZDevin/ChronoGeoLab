import json
from pathlib import Path

import geopandas as gpd
import pandas as pd
import pytest
from shapely.geometry import Point

from chronogeolab import Client
from chronogeolab.exposure import match_exposure
from chronogeolab.options import Density, Trajectory

from .conftest import EXAMPLES


def test_data(client):
    df = pd.DataFrame(dict(x=[0, 1], y=[0, 1], t=[1735725600, 1735729200]))
    with pytest.raises(ValueError, match="time_unit"):
        client.trajectory(df, time="t", longitude="x", latitude="y", crs=4326)
    ds = client.trajectory(df, time="t", longitude="x", latitude="y", crs=4326, time_unit="s")
    assert ds.frame().t[0] == "2025-01-01T10:00:00+00:00"
    assert df.t[0] == 1735725600
    geo = gpd.GeoDataFrame(df, geometry=[Point(0, 0), Point(10, 10)], crs=3857)
    assert client.dataset(geo).frame().geometry.x[1] == pytest.approx(0.00008983153)
    with pytest.raises(ValueError, match="CRS"):
        client.dataset(geo.set_crs(None, allow_override=True))
    assert Trajectory(time_window_minutes=5).wire()["timeWindow"] == 300000
    assert Density(time_slices=3).wire()["nTimeSlices"] == 3
    with pytest.raises(ValueError):
        Density(unknown=3)
    with pytest.raises(ValueError):
        client.workspace.path("../escape")


def test_matching(client):
    fixture = Path(__file__).parents[2] / "app/front-end/src/services/exposure-parity.json"
    case = json.loads(fixture.read_text())
    grid = client.environment(
        pd.DataFrame(case["columns"]), longitude="lon", latitude="lat", crs=4326
    )
    assert match_exposure(case["plan"], grid.collection(), "val")["values"] == case["expected"]


def test_maps_and_revisions(client, gps):
    frame = gps.frame()
    frame["payload"] = "</script><script>alert(1)</script>"
    view = client.map().add_layer(frame, kind="point", label="Observations")
    stale = client.get_map(view.id)
    view.update(opacity=0.5, camera={"pitch": 45})
    with pytest.raises(ValueError, match="Stale"):
        stale.update(opacity=0.4)
    with pytest.raises(ValueError):
        view.update(color="missing")
    assert "</script><script>alert(1)" not in view.to_html()
    assert 'sandbox="allow-scripts"' in view._repr_html_()
    path = client.workspace.path(gps.id, ".geojson")
    path.write_text("{}")
    with pytest.raises(ValueError, match="STALE_RUN_INPUT"):
        gps.collection()


def test_analysis_replay(client, gps, env, monkeypatch):
    result = client.dynamic_exposure(
        gps,
        env,
        indicator="pm25_ug_m3",
        threshold=10,
        ground_projection=True,
        observation_start="2025-01-01T10:00Z",
        observation_end="2025-01-01T13:00Z",
    )
    assert result.layers == ["cubes", "trajectory", "ground"]
    with pytest.raises(ValueError, match="excludes all"):
        result.map("cubes", color="env_value", minimum=999)
    view = result.map("cubes", color="env_value", visible=False)
    assert client.get_map(view.id).spec == view.spec
    summary = result.summary["exposure"]
    assert summary["mean"] == 25
    assert summary["integral"] == pytest.approx(16 + 2 / 3)
    assert summary["coverage"] == pytest.approx(2 / 3)
    assert summary["matchedShareOfPlan"] == pytest.approx(1 / 9)
    assert summary["aboveThresholdSeconds"] == 1800
    assert result.table("people").person.tolist() == ["A", "B"]
    assert pd.isna(result.table("people").iloc[1]["mean"])
    assert result.layer("cubes").exposure_integral.sum() == pytest.approx(summary["integral"])
    result.save_preset("pm25")
    lab = Client(client.workspace.root)
    assert lab.list_presets() == ["pm25"]
    with pytest.raises(ValueError, match="environmental"):
        lab.run_preset("pm25", gps=gps)
    again = lab.run_preset("pm25", gps=gps, environment=env)
    assert again.summary == result.summary
    assert lab.get_run(result.id).rerun(time_slices=4).summary["exposure"] == summary
    monkeypatch.chdir(lab.workspace.root)
    scope = {}
    exec(result.python(), scope)
    assert scope["result"].summary == result.summary
    runs = lab.batch(
        "trajectory_quality", [{"max_gap_minutes": 5}, {"max_gap_minutes": 15}], gps=gps
    )
    assert lab.compare(runs)["quality.retainedSeconds"].tolist() == [0, 3600]
    with pytest.raises(ValueError, match="No selected|Choose a run"):
        runs[0].map()


def test_render_all(client, gps, env, tmp_path):
    import os

    from playwright.sync_api import sync_playwright

    roads = client.dataset(EXAMPLES / "roads.geojson")
    prism = client.space_time_prism(
        start={"lng": -79.38, "lat": 43.65, "timestamp": "2025-01-01T10:00Z"},
        end={"lng": -79.379, "lat": 43.65, "timestamp": "2025-01-01T10:08Z"},
        roads=roads,
        time_slices=4,
    )
    assert prism.summary["prism"]["total_budget_sec"] == 480
    assert prism.summary["road_source"] == roads.id
    path = client.time_geography(gps, show_2d=True)
    density = client.stkde(gps, time_slices=4, ground_projection=True, cell_size_m=50)
    cube = client.space_time_cube(gps, time_slices=4, measure="person_minutes")
    exp = client.dynamic_exposure(gps, env, indicator="pm25_ug_m3", ground_projection=True)
    assert {"trajectory", "ground"} <= set(path.layers)
    assert "density" in density.layers
    assert cube.layer("cubes").person_minutes.sum() == pytest.approx(60)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"),
            args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        for view in [
            prism.map(),
            path.map(),
            density.map().update(camera={"slice_index": 3}),
            cube.map(),
            exp.map(),
            exp.map("trajectory", color="#104030"),
            exp.map("ground"),
            client.map()
            .add_layer(gps.frame())
            .add_layer(cube.layer("cubes"), kind="cube", color="count"),
        ]:
            page = browser.new_page()
            errors = []
            page.on("pageerror", lambda exc, errors=errors: errors.append(str(exc)))
            page.on("request", lambda req, errors=errors: errors.append(req.url))
            page.set_content(view.to_html())
            page.wait_for_function("document.body.dataset.render", timeout=12000)
            assert page.get_attribute("body", "data-render") == "ready"
            assert page.locator("canvas").count() > 0 and not errors, errors
            assert page.locator("aside section").count() >= 1
            slider = page.get_by_role("slider", name="Time slice")
            if slider.count():
                slider.press("Home")
                slider.press("ArrowRight")
                page.wait_for_timeout(120)
                assert page.get_attribute("body", "data-render") == "ready" and not errors, errors
            page.close()
        browser.close()
    saved = exp.map(layer="cubes", color="env_value").save_png(tmp_path / "test.png")
    assert saved.read_bytes().startswith(b"\x89PNG")
