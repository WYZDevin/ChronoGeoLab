"""Verify the desktop HTTP boundary independently of the windowing runtime."""

import importlib.util
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
spec = importlib.util.spec_from_file_location("desktop_main", Path(__file__).parents[1] / "main.py")
desktop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(desktop)


def test_desktop_serves_ui_assets_and_real_api(tmp_path):
    (tmp_path / "index.html").write_text("<html>desktop</html>")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets/main.js").write_text("console.log('desktop')")
    client = desktop.create_desktop_app(tmp_path).test_client()
    assert client.get("/").data == b"<html>desktop</html>"
    assert client.get("/assets/main.js").status_code == 200
    assert client.get("/api/v1/health").json["status"] == "healthy"
    assert client.get("/api/v1/tools").status_code == 200
    for path in ("/api/unknown", "/assets/missing.js", "/../main.py", "/assets/../../main.py"):
        assert client.get(path).status_code == 404


def test_missing_frontend_fails_before_opening_window(tmp_path):
    with pytest.raises(FileNotFoundError, match="Frontend build missing"):
        desktop.create_desktop_app(tmp_path)


def test_local_desktop_origin_accepts_personal_key_requests(tmp_path, monkeypatch):
    (tmp_path / "index.html").write_text("<html>desktop</html>")
    monkeypatch.delenv("CGL_AI_ENABLED", raising=False)
    monkeypatch.delenv("CGL_AI_ACCESS_TOKEN", raising=False)
    client = desktop.create_desktop_app(tmp_path).test_client()
    local_url = "http://127.0.0.1:54102"
    root = "/api/v1/assistant"
    caps = client.get(f"{root}/capabilities?provider=openrouter", base_url=local_url)
    assert caps.json["enabled"]
    assert caps.json["requiresToken"] is False
    response = client.post(
        f"{root}/plan",
        base_url=local_url,
        headers={"Origin": local_url, "X-Assistant-Target": caps.json["target"]},
        json={},
    )
    # The origin passes, then credential validation stops this request before a model call.
    assert response.status_code == 422
    assert response.json["code"] == "openrouter_key"


def test_openrouter_key_survives_a_desktop_restart(tmp_path):
    (tmp_path / "index.html").write_text("<html>desktop</html>")
    key_path = tmp_path / "openrouter.key"
    route = "/api/v1/desktop/openrouter-key"
    key = "sk-or-v1-" + "a" * 64
    first = desktop.create_desktop_app(tmp_path, credential_path=key_path, session="launch-1")
    first_client = first.test_client()
    first_url = "http://127.0.0.1:54102"
    first_headers = {"X-Desktop-Session": "launch-1", "Origin": first_url}
    assert first_client.get(route, base_url=first_url).status_code == 403
    assert first_client.put(route, base_url=first_url, headers=first_headers, json={"key": "invalid"}).status_code == 422
    assert not key_path.exists()
    assert first_client.put(route, base_url=first_url, headers=first_headers, json={"key": key}).status_code == 204

    second = desktop.create_desktop_app(tmp_path, credential_path=key_path, session="launch-2")
    second_client = second.test_client()
    second_url = "http://127.0.0.1:54103"
    second_headers = {"X-Desktop-Session": "launch-2", "Origin": second_url}
    assert second_client.get(route, base_url=second_url, headers=first_headers).status_code == 403
    assert second_client.get(
        route, base_url=second_url,
        headers=second_headers | {"Origin": "https://example.invalid"},
    ).status_code == 403
    saved = second_client.get(route, base_url=second_url, headers=second_headers)
    assert saved.json == {"key": key}
    assert saved.headers["Cache-Control"] == "no-store"
    assert second_client.put(route, base_url=second_url, headers=second_headers, json={"key": ""}).status_code == 204
    assert not key_path.exists()
    assert second_client.get(route, base_url=second_url, headers=second_headers).json == {"key": ""}
