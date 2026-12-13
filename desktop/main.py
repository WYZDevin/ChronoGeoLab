"""Desktop host. The browser UI and analysis API share a loopback origin."""

import argparse
import ctypes
import json
import logging
import os
import secrets
import sys
import threading
from contextlib import contextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path
from urllib.request import urlopen

from flask import abort, send_from_directory
from release import VERSION
from smoke import check_analysis, check_assistant, check_window
from waitress import create_server, wasyncore

logger = logging.getLogger(__name__)

if not getattr(sys, "frozen", False):
    # Use this checkout even if the desktop virtualenv has an older backend installed.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app/back-end"))


def frontend_directory():
    if getattr(sys, "frozen", False):
        return Path(__file__).resolve().parent / "frontend"
    return Path(__file__).resolve().parents[1] / "app/front-end/dist"


def create_desktop_app(frontend, *, credential_path=None, preset_directory=None, session=None):
    frontend = Path(frontend).resolve()
    if not (frontend / "index.html").is_file():
        raise FileNotFoundError("Frontend build missing. Run the desktop build script first.")
    from app import create_app

    app = create_app()
    if credential_path is not None and session is not None:
        from credentials import register_openrouter_storage

        register_openrouter_storage(app, credential_path, session)
    if preset_directory is not None and session is not None:
        from presets import register_preset_storage

        register_preset_storage(app, preset_directory, session)

    @app.get("/")
    def index():
        return send_from_directory(frontend, "index.html")

    @app.get("/<path:filename>")
    def assets(filename):
        # Missing API paths must remain 404, never return the SPA document.
        if filename == "api" or filename.startswith("api/"):
            abort(404)
        return send_from_directory(frontend, filename)

    return app


def data_directory():
    if sys.platform == "darwin":
        base = Path.home() / "Library/Application Support"
    else:
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local/share"))
    base = Path(os.environ.get("CGL_DESKTOP_DATA_HOME", base))
    directory = base / "ChronoGeoLab"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


@contextmanager
def local_server(app):
    channels = {}
    server = create_server(app, map=channels, host="127.0.0.1", port=0, threads=4)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.effective_port}"
    finally:
        server.task_dispatcher.shutdown()
        # Close idle browser connections and the listener on Waitress's own thread.
        # Closing them from the UI thread can invalidate a pending select() on macOS.
        server.trigger.pull_trigger(lambda: wasyncore.close_all(channels))
        thread.join(timeout=5)
        if thread.is_alive() or channels:
            raise RuntimeError("The local analysis server did not shut down cleanly.")


def windows_startup_message(error, log):
    detail = str(error)
    if "Python.Runtime.Loader.Initialize" in detail or "Python.Runtime.dll" in detail:
        hint = (
            "Windows could not load Python.Runtime.dll, the app's .NET component. "
            "If you used the folder-based ZIP, try the standalone portable EXE or installer."
        )
    elif "webview2" in detail.lower():
        hint = "Check that Microsoft Edge WebView2 Runtime is installed and up to date."
    else:
        hint = f"{type(error).__name__}: {detail[:350]}"
    return f"ChronoGeoLab {VERSION} could not start.\n\n{hint}\n\nDetails: {log}"


def main():
    parser = argparse.ArgumentParser()
    checks = parser.add_mutually_exclusive_group()
    checks.add_argument("--smoke-test", action="store_true", help="Check bundled UI/API without a GUI")
    checks.add_argument("--window-test", action="store_true", help="Open and verify the native UI")
    args = parser.parse_args()
    directory = data_directory()
    handler = RotatingFileHandler(directory / "desktop.log", maxBytes=2_000_000, backupCount=2)
    logging.basicConfig(level=logging.INFO, handlers=[handler])
    os.environ.setdefault("STP_OSM_CACHE_DIR", str(directory / "osm-cache"))
    try:
        # The launch token is passed in a URL fragment, which stays in the WebView.
        session = secrets.token_urlsafe(32)
        app = create_desktop_app(
            frontend_directory(), credential_path=directory / "openrouter.key",
            preset_directory=directory / "analysis-presets", session=session,
        )
        with local_server(app) as url:
            with urlopen(f"{url}/api/v1/health", timeout=15) as response:
                assert json.load(response)["status"] == "healthy"
            if args.smoke_test:
                with urlopen(url, timeout=15) as response:
                    assert b"<html" in response.read().lower()
                with urlopen(f"{url}/api/v1/tools", timeout=15) as response:
                    assert response.status == 200
                with urlopen(f"{url}/examples/group_analysis.py", timeout=15) as response:
                    assert b"def by_person(" in response.read()
                check_assistant(url)
                check_analysis(url)
                print("Desktop smoke test passed: UI, assistant API and all four analysis tools.")
            else:
                import webview

                webview.settings["ALLOW_DOWNLOADS"] = True
                window = webview.create_window(
                    f"ChronoGeoLab {VERSION}", f"{url}/#desktop-session={session}",
                    width=1440, height=960, min_size=(1000, 700),
                )
                ready = threading.Event()
                webview.start(
                    func=check_window if args.window_test else None, args=(window, ready),
                    gui="edgechromium" if sys.platform == "win32" else None,
                    storage_path=str(directory / "webview"),
                )
                if args.window_test and not ready.is_set():
                    raise RuntimeError("The native browser did not render the workspace.")
        return 0
    except Exception as error:
        logger.exception("Desktop startup failed")
        if sys.platform == "win32" and not (args.smoke_test or args.window_test):
            ctypes.windll.user32.MessageBoxW(
                0,
                windows_startup_message(error, directory / "desktop.log"),
                "ChronoGeoLab",
                0x10,
            )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
