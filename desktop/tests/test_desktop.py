"""Verify the desktop HTTP boundary independently of the windowing runtime."""

import importlib.util
import sys
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlsplit

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
spec = importlib.util.spec_from_file_location("desktop_main", Path(__file__).parents[1] / "main.py")
desktop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(desktop)


@pytest.mark.parametrize(("error", "expected", "irrelevant"), [
    (RuntimeError("Failed to resolve Python.Runtime.Loader.Initialize from Python.Runtime.dll"),
     "Python.Runtime.dll", "WebView2"),
    (RuntimeError("WebView2 runtime not found"), "Microsoft Edge WebView2", "Python.Runtime.dll"),
    (PermissionError("Access is denied"), "Access is denied", "WebView2"),
])
def test_startup_dialog_identifies_the_failing_component(error, expected, irrelevant):
    message = desktop.windows_startup_message(error, Path("desktop.log"))
    assert expected in message
    assert irrelevant not in message
    assert "desktop.log" in message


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


def test_server_stops_with_idle_webview_connection(tmp_path):
    (tmp_path / "index.html").write_text("<html>desktop</html>")
    app = desktop.create_desktop_app(tmp_path)
    with desktop.local_server(app) as url:
        connection = HTTPConnection(urlsplit(url).netloc, timeout=5)
        connection.request("GET", "/")
        assert connection.getresponse().read() == b"<html>desktop</html>"
        assert connection.sock is not None
    try:
        assert connection.sock.recv(1) == b""
    finally:
        connection.close()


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


def test_analysis_presets_survive_restart_and_update_one_record(tmp_path):
    (tmp_path / "index.html").write_text("<html>desktop</html>")
    directory = tmp_path / "presets"
    route = "/api/v1/desktop/analysis-presets"
    first_url = "http://127.0.0.1:54102"
    first = desktop.create_desktop_app(tmp_path, preset_directory=directory, session="first").test_client()
    headers = {"X-Desktop-Session": "first", "Origin": first_url}
    original = {"id": "5de51c4a-dd19-4cae-8aaf-5a579f364054", "name": "Original", "version": 1}
    other = {"id": "580a2b37-3bcd-401d-b87b-632889cd6e32", "name": "Other", "version": 1}
    assert first.get(route, base_url=first_url).status_code == 403
    assert first.get(route, base_url=first_url, headers=headers).json == []
    for preset in (original, other):
        assert first.put(f"{route}/{preset['id']}", base_url=first_url, headers=headers, json=preset).status_code == 204

    second_url = "http://127.0.0.1:54103"
    second = desktop.create_desktop_app(tmp_path, preset_directory=directory, session="second").test_client()
    second_headers = {"X-Desktop-Session": "second", "Origin": second_url}
    url = f"{route}/{original['id']}"
    renamed = {**original, "name": "Updated"}
    assert second.put(url, base_url=second_url, headers=headers, json=renamed).status_code == 403
    assert second.put(url, base_url=second_url, headers=second_headers, json=other).status_code == 422
    assert second.put(url, base_url=second_url, headers=second_headers, json=renamed).status_code == 204
    response = second.get(route, base_url=second_url, headers=second_headers)
    assert response.headers["Cache-Control"] == "no-store"
    assert {item["id"]: item["name"] for item in response.json} == {original["id"]: "Updated", other["id"]: "Other"}
