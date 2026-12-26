"""Stateless assistant API. The GIS endpoint remains the only analysis entry point."""

import os
from collections import deque
from hmac import compare_digest
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit

import requests
from flask import Blueprint, Flask, jsonify, request
from pydantic import ValidationError

from .contracts import DATA_TOOLS, TOOLS, PlanRequest
from .provider import (
    LOOPBACK,
    OPENROUTER_KEY,
    OPENROUTER_TARGET,
    Config,
    OpenRouterError,
    PlanResponseError,
    personal_model,
    plan,
    valid_model_id,
)

OPENROUTER_ERRORS = {
    400: "Check the OpenRouter model ID and its support for tool calling.",
    401: "OpenRouter rejected the API key. Check the key in AI configuration.",
    402: "Insufficient OpenRouter credits. Check the account balance or spending limit.",
    403: "OpenRouter denied this request. Check the key and model permissions.",
    404: "No compatible OpenRouter endpoint. Choose a model that supports tool calling.",
    429: "OpenRouter rate limit reached. Wait a moment before trying again.",
    503: "OpenRouter has no available provider for this model. Try another model.",
}


def _allowed_origin(origins: set[str]) -> bool:
    origin = request.headers.get("Origin")
    if not origin:
        return True  # Non-browser clients still require loopback or an access token.
    if origin in origins:
        return True
    try:
        parsed = urlsplit(origin)
        return (
            parsed.hostname in LOOPBACK
            and parsed.scheme in {"http", "https"}
            and (parsed.port == 5173 or origin == request.host_url.rstrip("/"))
        )
    except ValueError:
        return False


def _on_device() -> bool:
    # The development proxy forwards the originating address. A loopback proxy
    # connection alone must not give a remote caller access to paid planning.
    return (
        request.remote_addr in LOOPBACK
        and urlsplit(request.host_url).hostname in LOOPBACK
        and all(addr in LOOPBACK or addr == "::ffff:127.0.0.1" for addr in request.access_route)
    )


def _error(status: int, code: str, message: str, request_id: str = ""):
    return jsonify(
        code=code, message=message, retryable=status in {429, 502, 503, 504}, requestId=request_id
    ), status


def register_assistant(app: Flask) -> None:
    api = Blueprint("assistant", __name__, url_prefix="/api/v1/assistant")
    config = Config.load()
    default_model = personal_model()
    token = os.getenv("CGL_AI_ACCESS_TOKEN", "").strip()
    origins = {o.strip() for o in os.getenv("CGL_AI_ORIGINS", "").split(",") if o.strip()}
    # Bounded, per-process admission budget. No project data, prompts or chat history.
    recent: deque[float] = deque()
    lock = Lock()

    @api.before_request
    def check_origin():
        if not _allowed_origin(origins):
            return _error(403, "origin", "Assistant access is not allowed from this site.")

    @api.after_request
    def no_store(response):
        response.headers["Cache-Control"] = "no-store"
        return response

    @api.get("/capabilities")
    def capabilities():
        # Personal configuration is opt-in so older clients keep their original response.
        personal = request.args.get("provider") == "openrouter"
        available = [TOOLS[0]]
        if request.args.get("tools") == "multi":
            available = list(TOOLS if request.args.get("prism") == "1" else DATA_TOOLS)
        if not token and not _on_device():
            if personal:
                return jsonify(version=1, enabled=False, reason="access_token_required")
            return jsonify(version=1, enabled=False)
        if personal and default_model:
            return jsonify(
                version=1,
                enabled=True,
                provider="openrouter.ai",
                model=default_model,
                target=OPENROUTER_TARGET + default_model,
                requiresToken=bool(token),
                availableTools=available,
            )
        if personal:
            return jsonify(version=1, enabled=False, reason="disabled")
        if not config:
            return jsonify(version=1, enabled=False)
        return jsonify(
            version=1,
            enabled=True,
            provider=config.host,
            model=config.model,
            target=config.target,
            requiresToken=bool(token),
            availableTools=available,
        )

    @api.post("/plan")
    def propose():
        target = request.headers.get("X-Assistant-Target", "")
        personal = target.startswith(OPENROUTER_TARGET)
        if not (default_model if personal else config):
            return _error(503, "disabled", "Assistant is not configured.")
        if token:
            auth = request.headers.get("Authorization", "")
            if not compare_digest(auth.encode(), f"Bearer {token}".encode()):
                return _error(403, "access", "Check the assistant access token.")
        elif not _on_device():
            return _error(403, "access", "Remote access requires an assistant access token.")
        if personal:
            model = target.removeprefix(OPENROUTER_TARGET)
            key = request.headers.get("X-OpenRouter-Key", "").strip()
            if not OPENROUTER_KEY.fullmatch(key):
                return _error(422, "openrouter_key", "Enter a valid OpenRouter API key.")
            if not valid_model_id(model):
                return _error(
                    422, "openrouter_model", "Use an OpenRouter model ID like vendor/model."
                )
            selected = Config.openrouter(model, key)
        else:
            if not config or target != config.target or "X-OpenRouter-Key" in request.headers:
                return _error(403, "target", "Refresh and review the current model destination.")
            selected = config
        if request.content_length is None or request.content_length > 65_536:
            return _error(413, "size", "The planning request exceeds 64 KiB.")
        try:
            req = PlanRequest.model_validate(request.get_json(silent=True))
        except (ValidationError, RecursionError):
            return _error(422, "invalid_request", "Check the question and column references.")
        with lock:
            now = monotonic()
            while recent and now - recent[0] >= 60:
                recent.popleft()
            if len(recent) >= 10:
                return _error(429, "limit", "Please wait a minute before retrying.", req.requestId)
            recent.append(now)
        try:
            result = plan(selected, req)
        except OpenRouterError as exc:
            status = exc.status if exc.status in OPENROUTER_ERRORS else 502
            message = OPENROUTER_ERRORS.get(status, "OpenRouter could not complete the request.")
            if not personal and status == 401:
                message = "OpenRouter rejected the server key. Contact the server administrator."
            return _error(status, "openrouter_error", message, req.requestId)
        except requests.Timeout:
            return _error(504, "timeout", "The model timed out. Try again.", req.requestId)
        except PlanResponseError as exc:
            return _error(502, "invalid_response", str(exc), req.requestId)
        except requests.ConnectionError:
            return _error(
                502,
                "invalid_response",
                "Could not reach the model service. Try again.",
                req.requestId,
            )
        except (
            requests.RequestException,
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            AttributeError,
            RecursionError,
        ):
            return _error(
                502,
                "invalid_response",
                "The model returned an invalid plan. Try again or use the 3D path preset.",
                req.requestId,
            )
        return jsonify(version=1, requestId=req.requestId, **result)

    app.register_blueprint(api)
