"""Personal OpenRouter credentials for the desktop host."""

import os
from hmac import compare_digest
from pathlib import Path
from tempfile import mkstemp

from flask import Flask, jsonify, request


def valid_desktop_session(session: str) -> bool:
    origin = request.headers.get("Origin")
    supplied = request.headers.get("X-Desktop-Session", "")
    return (
        request.remote_addr == "127.0.0.1"
        and (origin is None or origin == request.host_url.rstrip("/"))
        and compare_digest(supplied.encode(), session.encode())
    )


def write_desktop_file(path: Path, text: str, encoding: str = "utf-8") -> None:
    fd, name = mkstemp(dir=path.parent)
    temporary = Path(name)
    try:
        with os.fdopen(fd, "w", encoding=encoding) as file:
            file.write(text)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def register_openrouter_storage(app: Flask, path: Path, session: str) -> None:
    from app.assistant.provider import OPENROUTER_KEY

    @app.route("/api/v1/desktop/openrouter-key", methods=["GET", "PUT"])
    def openrouter_key():
        if not valid_desktop_session(session):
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
            write_desktop_file(path, key, encoding="ascii")
        return "", 204
