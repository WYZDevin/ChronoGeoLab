"""Persist analysis presets across launches of the desktop webview."""

import json
from pathlib import Path
from uuid import UUID

from flask import Flask, jsonify, request

from credentials import valid_desktop_session, write_desktop_file


def register_preset_storage(app: Flask, directory: Path, session: str) -> None:
    @app.get("/api/v1/desktop/analysis-presets")
    def list_presets():
        if not valid_desktop_session(session):
            return "", 403
        presets = []
        for path in directory.glob("*.json"):
            try:
                presets.append(json.loads(path.read_text(encoding="utf-8")))
            except (ValueError, FileNotFoundError):
                continue
        response = jsonify(presets)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.put("/api/v1/desktop/analysis-presets/<uuid:preset_id>")
    def save_preset(preset_id: UUID):
        if not valid_desktop_session(session):
            return "", 403
        if request.content_length is None or request.content_length > 65_536:
            return "", 413
        preset = request.get_json(silent=True)
        if not isinstance(preset, dict) or preset.get("id") != str(preset_id):
            return "", 422
        try:
            text = json.dumps(preset, ensure_ascii=False, allow_nan=False)
        except (ValueError, RecursionError):
            return "", 422
        directory.mkdir(parents=True, exist_ok=True)
        write_desktop_file(directory / f"{preset_id}.json", text)
        return "", 204
