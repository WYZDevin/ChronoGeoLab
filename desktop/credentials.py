"""Personal OpenRouter credentials for the desktop host."""

import os
from hmac import compare_digest
from pathlib import Path
from tempfile import mkstemp

from flask import Flask, jsonify, request


def register_openrouter_storage(app: Flask, path: Path, session: str) -> None:
    from app.assistant.provider import OPENROUTER_KEY

    @app.route("/api/v1/desktop/openrouter-key", methods=["GET", "PUT"])
    def openrouter_key():
        origin = request.headers.get("Origin")
        supplied = request.headers.get("X-Desktop-Session", "")
        if (
            request.remote_addr != "127.0.0.1"
            or (origin is not None and origin != request.host_url.rstrip("/"))
            or not compare_digest(supplied.encode(), session.encode())
        ):
            return "", 403

        if request.method == "GET":
            try:
                key = path.read_text(encoding="ascii").strip()
            except FileNotFoundError:
                key = ""
            except UnicodeError:
                key = ""
            response = jsonify(key=key if OPENROUTER_KEY.fullmatch(key) else "")
            response.headers["Cache-Control"] = "no-store"
            return response

        if request.content_length is None or request.content_length > 512:
            return "", 413
        body = request.get_json(silent=True)
        key = body.get("key") if isinstance(body, dict) else None
        if not isinstance(key, str) or (key and not OPENROUTER_KEY.fullmatch(key)):
            return "", 422
        if not key:
            path.unlink(missing_ok=True)
        else:
            # Replace the file atomically so an interrupted edit leaves a complete key.
            fd, name = mkstemp(dir=path.parent)
            temporary = Path(name)
            try:
                with os.fdopen(fd, "w", encoding="ascii") as file:
                    file.write(key)
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
        return "", 204
