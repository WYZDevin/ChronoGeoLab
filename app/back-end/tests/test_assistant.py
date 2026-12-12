"""Planning is side-effect free. Exercise the Flask boundary with an isolated provider."""

import json
from unittest.mock import Mock

import pytest
import requests

from app import create_app
from app.assistant.provider import OPENROUTER_BASE, OPENROUTER_MODEL, Config

ROOT = "/api/v1/assistant"
CAPS = ROOT + "/capabilities"
PLAN = ROOT + "/plan"
PERSONAL = CAPS + "?provider=openrouter"
TEST_KEY = "sk-or-v1-" + "a" * 64


@pytest.fixture(autouse=True)
def service(monkeypatch):
    monkeypatch.delenv("OPENROUTER_MODEL", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    for key in ("ACCESS_TOKEN", "ORIGINS", "API_KEY"):
        monkeypatch.delenv(f"CGL_AI_{key}", raising=False)
    monkeypatch.setenv("CGL_AI_ENABLED", "1")
    monkeypatch.setenv("CGL_AI_MODEL", "synthetic")
    monkeypatch.setenv("CGL_AI_BASE_URL", "http://127.0.0.1:11434/v1/")
    post = Mock()
    monkeypatch.setattr("app.assistant.provider.requests.post", post)
    return post


@pytest.fixture
def body():
    return {
        "version": 1,
        "question": "按标签找停留至少5分钟的位置，并显示地面路径",
        "requestId": "ask-1",
        "availableTools": ["time-geography"],
        "datasets": [
            {
                "ref": "d1",
                "fields": [
                    {"ref": "f1", "role": "time", "kind": "datetime"},
                    {"ref": "f2", "role": "trajectory_id", "kind": "category"},
                    {"ref": "f3", "role": "stay_label", "kind": "category"},
                ],
            }
        ],
        "previous": None,
    }


def headers(client):
    caps = client.get(CAPS)
    assert caps.headers["Cache-Control"] == "no-store"
    return {"X-Assistant-Target": caps.json["target"]}


def model_reply(service, proposal, function="propose_trajectory"):
    call = {
        "type": "function",
        "function": {"name": function, "arguments": json.dumps(proposal)},
    }
    response = {"choices": [{"finish_reason": "tool_calls", "message": {"tool_calls": [call]}}]}
    service.return_value.status_code = 200
    service.return_value.json.return_value = response
    return response["choices"][0]


def test_disabled_is_inert(monkeypatch, service, body):
    monkeypatch.delenv("CGL_AI_ENABLED")
    client = create_app().test_client()
    assert client.get(CAPS).json == {"version": 1, "enabled": False}
    assert client.post(PLAN, json=body).status_code == 503
    service.assert_not_called()


def test_unconfigured_local_install_accepts_personal_keys_per_request(
    monkeypatch, service, body, caplog
):
    for name in ("CGL_AI_ENABLED", "CGL_AI_BASE_URL", "CGL_AI_MODEL"):
        monkeypatch.delenv(name)
    client = create_app().test_client()
    caps = client.get(PERSONAL)
    assert caps.json == {
        "enabled": True,
        "provider": "openrouter.ai",
        "model": OPENROUTER_MODEL,
        "target": f"openrouter:{OPENROUTER_MODEL}",
        "requiresToken": False,
        "availableTools": ["time-geography"],
        "version": 1,
    }
    assert caps.headers["Cache-Control"] == "no-store"
    service.assert_not_called()
    target = {"X-Assistant-Target": "openrouter:example/tool-model:free"}
    model_reply(service, {"kind": "plan", "changes": {"minStayMinutes": 10}})
    for key in (TEST_KEY, "sk-or-v1-" + "b" * 64):
        response = client.post(PLAN, headers=target | {"X-OpenRouter-Key": key}, json=body)
        assert response.status_code == 200
        assert response.json["action"]["options"]["minStayMinutes"] == 10
        assert service.call_args.args == ("https://openrouter.ai/api/v1/chat/completions",)
        sent = service.call_args.kwargs
        assert sent["headers"] == {"Authorization": f"Bearer {key}"}
        assert sent["json"]["model"] == "example/tool-model:free"
        assert sent["json"]["provider"] == {"require_parameters": True}
        assert sent["allow_redirects"] is False
        assert (
            key not in str(sent["json"]) + response.text + caplog.text + client.get(PERSONAL).text
        )
        assert client.post(PLAN, headers=target, json=body).status_code == 422
    assert service.call_count == 2


def test_personal_key_is_pinned_and_separate_from_server_and_panel_keys(monkeypatch, body, service):
    monkeypatch.setenv("CGL_AI_API_KEY", "managed-secret")
    monkeypatch.setenv("CGL_AI_ACCESS_TOKEN", "panel-secret")
    monkeypatch.setenv("OPENROUTER_MODEL", "example/custom-model")
    client = create_app().test_client()
    caps = client.get(PERSONAL).json
    assert caps["model"] == "example/custom-model" and caps["requiresToken"]
    h = {"X-Assistant-Target": caps["target"], "X-OpenRouter-Key": TEST_KEY}
    assert client.post(PLAN, headers=h, json=body).status_code == 403
    auth = {"Authorization": "Bearer panel-secret"}
    wrong = headers(client) | auth | {"X-OpenRouter-Key": TEST_KEY}
    assert client.post(PLAN, headers=wrong, json=body).status_code == 403
    service.assert_not_called()
    model_reply(service, {"kind": "plan", "changes": {}})
    assert client.post(PLAN, headers=h | auth, json=body).status_code == 200
    assert service.call_args.args == (OPENROUTER_BASE + "/chat/completions",)
    assert service.call_args.kwargs["headers"] == {"Authorization": f"Bearer {TEST_KEY}"}
    assert "panel-secret" not in str(service.call_args)
    assert "managed-secret" not in str(service.call_args)
    assert client.post(PLAN, headers=headers(client) | auth, json=body).status_code == 200
    assert service.call_args.args == ("http://127.0.0.1:11434/v1/chat/completions",)
    assert TEST_KEY not in str(service.call_args)
    assert "provider" not in service.call_args.kwargs["json"]


def test_openrouter_server_credential_and_model_are_pinned(monkeypatch, service, body):
    monkeypatch.delenv("CGL_AI_BASE_URL")
    monkeypatch.delenv("CGL_AI_MODEL")
    monkeypatch.setenv("OPENROUTER_API_KEY", TEST_KEY)
    client = create_app().test_client()
    caps = client.get(CAPS)
    assert caps.json["provider"] == "openrouter.ai" and caps.json["model"] == OPENROUTER_MODEL
    assert TEST_KEY not in caps.text
    assert (
        client.post(PLAN, headers={"X-Assistant-Target": "openrouter:x/y"}, json=body).status_code
        == 422
    )
    service.assert_not_called()
    model_reply(service, {"kind": "plan", "changes": {}})
    assert client.post(PLAN, headers=headers(client), json=body).status_code == 200
    assert service.call_args.kwargs["headers"] == {"Authorization": f"Bearer {TEST_KEY}"}
    monkeypatch.setenv("CGL_AI_BASE_URL", "https://other.example/v1")
    monkeypatch.setenv("CGL_AI_MODEL", "custom")
    assert Config.load() is None


def test_personal_key_cannot_bypass_disabled_remote_origin_or_model_guards(
    monkeypatch, client, service, body
):
    h = {"X-Assistant-Target": "openrouter:vendor/model", "X-OpenRouter-Key": TEST_KEY}
    for invalid in (
        "https://example.org",
        "vendor/../model",
        "vendor",
        "vendor/a b",
        "x/" + "z" * 160,
    ):
        bad = h | {"X-Assistant-Target": "openrouter:" + invalid}
        assert client.post(PLAN, headers=bad, json=body).status_code == 422
    bad = h | {"X-OpenRouter-Key": "sk-other-provider"}
    assert client.post(PLAN, headers=bad, json=body).status_code == 422
    assert client.post(PLAN, headers=h, json=body | {"key": TEST_KEY}).status_code == 422
    assert (
        client.post(PLAN, headers=h | {"Origin": "https://other.example"}, json=body).status_code
        == 403
    )
    remote = {"REMOTE_ADDR": "10.0.0.2"}
    remote_caps = client.get(PERSONAL, environ_overrides=remote).json
    assert not remote_caps["enabled"] and remote_caps["reason"] == "access_token_required"
    assert client.post(PLAN, headers=h, json=body, environ_overrides=remote).status_code == 403
    monkeypatch.setenv("CGL_AI_ENABLED", "0")
    disabled = create_app().test_client()
    disabled_caps = disabled.get(PERSONAL).json
    assert not disabled_caps["enabled"] and disabled_caps["reason"] == "disabled"
    assert disabled.post(PLAN, headers=h, json=body).status_code == 503
    service.assert_not_called()


@pytest.mark.parametrize("code", [400, 401, 402, 403, 404, 429, 503])
def test_openrouter_errors_are_sanitized(client, service, body, caplog, code):
    h = {"X-Assistant-Target": "openrouter:vendor/model", "X-OpenRouter-Key": TEST_KEY}
    service.return_value.status_code = code
    service.return_value.json.return_value = {"error": {"code": code, "message": TEST_KEY}}
    response = client.post(PLAN, headers=h, json=body)
    assert response.status_code == code and response.json["code"] == "openrouter_error"
    assert TEST_KEY not in response.text + caplog.text
    service.return_value.status_code = 200
    assert client.post(PLAN, headers=h, json=body).status_code == code
    model_reply(service, {"kind": "clarify", "message": TEST_KEY})
    response = client.post(PLAN, headers=h, json=body)
    assert response.status_code == 502 and TEST_KEY not in response.text + caplog.text


@pytest.mark.parametrize(
    "url",
    [
        "http://models.example/v1",
        "https://user:pass@models.example/v1",
        "https://models.example/v1?key=secret",
        "http://localhost:invalid",
        "https://models.example/v1",  # remote endpoint without a server-side key
    ],
)
def test_invalid_or_uncredentialed_remote_destination(monkeypatch, url):
    monkeypatch.setenv("CGL_AI_BASE_URL", url)
    assert Config.load() is None


def test_browser_boundary_and_size(client, service, body):
    h = headers(client)
    assert client.post(PLAN, json=body).status_code == 403
    assert client.post(PLAN, headers={"X-Assistant-Target": "stale"}, json=body).status_code == 403
    assert (
        client.post(PLAN, headers=h | {"Origin": "https://other.example"}, json=body).status_code
        == 403
    )
    forwarded = {"X-Forwarded-For": "127.0.0.1, 10.1.2.3"}
    assert not client.get(CAPS, headers=forwarded).json["enabled"]
    assert client.post(PLAN, headers=h | forwarded, json=body).status_code == 403
    remote = {"REMOTE_ADDR": "10.0.0.2"}
    assert not client.get(CAPS, environ_overrides=remote).json["enabled"]
    assert client.post(PLAN, headers=h, json=body, environ_overrides=remote).status_code == 403
    assert (
        client.post(PLAN, headers=h, json=body, base_url="http://other.example").status_code == 403
    )
    assert client.post(PLAN, headers=h, data="x" * 65537).status_code == 413
    service.assert_not_called()


def test_model_key_never_returned_or_forwarded_as_context(monkeypatch, service, body, caplog):
    monkeypatch.setenv("CGL_AI_ACCESS_TOKEN", "panel-secret")
    monkeypatch.setenv("CGL_AI_BASE_URL", "https://models.example/v1")
    monkeypatch.setenv("CGL_AI_API_KEY", "service-secret")
    monkeypatch.setenv("CGL_AI_ORIGINS", "https://app.example")
    client = create_app().test_client()
    h = headers(client) | {"Origin": "https://app.example"}
    assert client.post(PLAN, headers=h, json=body).status_code == 403
    service.assert_not_called()
    h["Authorization"] = "Bearer panel-secret"
    model_reply(service, {"kind": "plan", "changes": {}})
    response = client.post(
        PLAN, headers=h, json=body, environ_overrides={"REMOTE_ADDR": "10.0.0.1"}
    )
    assert response.status_code == 200
    assert service.call_args.args == ("https://models.example/v1/chat/completions",)
    kwargs = service.call_args.kwargs
    assert kwargs["headers"] == {"Authorization": "Bearer service-secret"}
    assert kwargs["allow_redirects"] is False
    schema = kwargs["json"]["tools"][0]["function"]["parameters"]["properties"]["changes"]
    assert all("default" not in field for field in schema["properties"].values())
    assert kwargs["timeout"] == (5, 30)
    context = json.loads(kwargs["json"]["messages"][1]["content"])
    assert context == {
        "question": body["question"],
        "fields": body["datasets"][0]["fields"],
        "previous": None,
    }
    for secret in ("panel-secret", "service-secret"):
        assert secret not in str(response.json) + str(client.get(CAPS).json) + caplog.text + str(
            kwargs["json"]
        )


@pytest.mark.parametrize(
    "extra",
    [
        {"question": " "},
        {"question": "x" * 2001},
        {"availableTools": ["unknown"]},
        {"baseUrl": "https://other.example"},
        {"data": {"features": []}},
        {"previous": {"toolId": "stkde"}},
        {
            "datasets": [
                {
                    "ref": "d1",
                    "fields": [{"ref": "f1", "role": "time", "kind": "datetime", "name": "secret"}],
                }
            ]
        },
        {
            "datasets": [
                {"ref": "d1", "fields": [{"ref": "f1", "role": "time", "kind": "datetime"}] * 2}
            ]
        },
    ],
)
def test_reject_untrusted_context(client, body, service, extra):
    assert client.post(PLAN, headers=headers(client), json=body | extra).status_code == 422
    service.assert_not_called()


def test_sliding_options_enable_gps_stays(client, body, service):
    changes = {"stayDistanceThreshold": 75, "includeLastStay": True}
    model_reply(service, {"kind": "plan", "changes": changes})
    options = client.post(PLAN, headers=headers(client), json=body).json["action"]["options"]
    assert options["visualizeStay"] and not options["stayField"]
    assert options["stayDistanceThreshold"] == 75
    assert options["includeLastStay"] is True


def test_merge_only_requested_options(client, body, service):
    h = headers(client)
    model_reply(
        service,
        {
            "kind": "plan",
            "changes": {"show2D": True, "stayField": "f3", "minStayMinutes": 5, "timeWindow": 0.25},
        },
    )
    first = client.post(PLAN, headers=h, json=body).json
    assert first["kind"] == "plan" and first["requestId"] == "ask-1"
    action = first["action"]
    assert action["attributes"] == {"time": "f1"}
    assert action["options"]["userIdField"] == "f2"
    assert action["options"]["visualizeStay"]
    action["options"]["timeBreaks"] = "4h"  # a manual edit on the confirmation card
    model_reply(service, {"kind": "plan", "changes": {"minStayMinutes": 10}})
    body.update(question="Change it to 10 minutes", previous=action)
    second = client.post(PLAN, headers=h, json=body).json
    assert second["action"]["options"] == action["options"] | {"minStayMinutes": 10}
    body["previous"]["attributes"]["time"] = "f99"
    assert client.post(PLAN, headers=h, json=body).status_code == 422
    assert service.call_count == 2


def test_ambiguous_time_is_left_for_the_local_picker(client, body, service):
    body["datasets"][0]["fields"].append({"ref": "f4", "role": "time", "kind": "datetime"})
    model_reply(service, {"kind": "plan", "changes": {}})
    assert (
        client.post(PLAN, headers=headers(client), json=body).json["action"]["attributes"]["time"]
        == ""
    )


def test_basic_3d_plan_can_omit_changes(client, body, service):
    body["question"] = "visualize the data in 3d"
    model_reply(service, {"kind": "plan", "message": "Show a 3D trajectory."})
    response = client.post(PLAN, headers=headers(client), json=body)
    assert response.status_code == 200
    result = response.json
    assert result["kind"] == "plan" and "message" not in result
    assert result["action"]["attributes"] == {"time": "f1"}
    assert result["action"]["options"]["userIdField"] == "f2"
    assert result["action"]["options"]["showAxes"]
    assert not result["action"]["options"]["visualizeStay"]
    assert not result["action"]["options"]["show2D"]


@pytest.mark.parametrize(("function", "tool"), [
    ("propose_density", "stkde"),
    ("propose_cube", "space-time-cube"),
])
def test_model_selects_a_grid_tool_from_the_advertised_list(client, body, service, function, tool):
    available = ["time-geography", "stkde", "space-time-cube"]
    assert client.get(PERSONAL + "&tools=multi").json["availableTools"] == available
    body["availableTools"] = available
    h = headers(client)
    model_reply(service, {"kind": "plan", "changes": {"cellSizeMeters": 150}}, function)
    reply = client.post(PLAN, headers=h, json=body)
    assert reply.status_code == 200
    action = reply.json["action"]
    assert action["toolId"] == tool
    assert action["attributes"] == {"time": "f1"}
    assert action["options"]["cellSizeMeters"] == 150
    assert "visualizeStay" not in action["options"]
    sent = service.call_args.kwargs["json"]["tools"]
    assert [item["function"]["name"] for item in sent] == [
        "propose_trajectory", "propose_density", "propose_cube",
    ]

    body.update(previous=action, question="Use 8 time slices")
    model_reply(service, {"kind": "plan", "changes": {"timeSlices": 8}}, function)
    followup = client.post(PLAN, headers=h, json=body)
    assert followup.json["action"]["options"] == action["options"] | {"timeSlices": 8}

    body.update(previous=None, availableTools=["time-geography"])
    invalid = client.post(PLAN, headers=h, json=body)
    assert invalid.status_code == 502
    assert "action" not in invalid.json


def test_prism_plan_without_uploaded_data_uses_only_reviewable_settings(client, body, service):
    caps = client.get(PERSONAL + "&tools=multi&prism=1").json
    assert caps["availableTools"] == [
        "time-geography", "stkde", "space-time-cube", "space-time-prism",
    ]
    h = headers(client)
    body.update(
        question="用步行模式生成棱柱，停留至少两分钟",
        datasets=[],
        availableTools=["space-time-prism"],
    )
    model_reply(service, {"kind": "plan", "changes": {"minActivityMinutes": 2}}, "propose_prism")
    reply = client.post(PLAN, headers=h, json=body)
    assert reply.status_code == 200
    action = reply.json["action"]
    assert action == {
        "name": "run_tool", "toolId": "space-time-prism",
        "options": {"speedMode": "walking", "customSpeed": 5, "timeSlices": 15,
                    "minActivityMinutes": 2, "speedAdjustment": "off", "speedFactor": 0.7},
    }
    sent = service.call_args.kwargs["json"]
    assert json.loads(sent["messages"][1]["content"]) == {
        "question": body["question"], "fields": [], "previous": None,
    }
    (tool,) = sent["tools"]
    assert tool["function"]["name"] == "propose_prism"
    properties = tool["function"]["parameters"]["properties"]["changes"]["properties"]
    assert set(properties) == set(action["options"])

    body.update(previous=action, question="Use 7 time slices")
    model_reply(service, {"kind": "plan", "changes": {"timeSlices": 7}}, "propose_prism")
    followup = client.post(PLAN, headers=h, json=body)
    assert followup.json["action"]["options"] == action["options"] | {"timeSlices": 7}

    body.update(previous=None, availableTools=["space-time-prism", "stkde"])
    assert client.post(PLAN, headers=h, json=body).status_code == 422


@pytest.mark.parametrize("changes", [
    {"_anchorA": {"lng": 0, "lat": 0}}, {"roadNetworkData": {}},
    {"timeSlices": 31}, {"customSpeed": 121},
])
def test_prism_rejects_model_generated_anchors_roads_and_invalid_parameters(
    client, body, service, changes,
):
    body.update(datasets=[], availableTools=["space-time-prism"])
    model_reply(service, {"kind": "plan", "changes": changes}, "propose_prism")
    reply = client.post(PLAN, headers=headers(client), json=body)
    assert reply.status_code == 502
    assert "action" not in reply.json


def test_text_only_reply_shows_tool_call_guidance_without_upstream_text(client, body, service):
    choice = model_reply(service, {"kind": "plan", "changes": {}})
    choice.update(finish_reason="stop", message={"content": "upstream content"})
    response = client.post(PLAN, headers=headers(client), json=body)
    assert response.status_code == 502
    assert response.json["code"] == "invalid_response"
    assert "supports tool calling" in response.json["message"]
    assert "upstream content" not in response.text


@pytest.mark.parametrize("kind", ["clarify", "unsupported"])
def test_non_executable_reply(client, body, service, kind):
    model_reply(service, {"kind": kind, "message": "需要更多信息"})
    reply = client.post(PLAN, headers=headers(client), json=body).json
    assert reply["kind"] == kind and "action" not in reply


@pytest.mark.parametrize(
    "bad",
    [
        {"kind": "plan", "changes": {"_anchorA": 1}},
        {"kind": "plan", "changes": {"timeWindow": float("inf")}},
        {"kind": "plan", "changes": {"minStayMinutes": 0}},
        {"kind": "plan", "changes": {"userIdField": "f1"}},
        {"kind": "plan", "changes": {"stayField": "f99"}},
        {"kind": "plan", "changes": {"show2D": "yes"}},
        {"kind": "plan", "changes": {}, "toolId": "stkde"},
        {"kind": "clarify", "changes": {}, "message": "x"},
        {"kind": "unsupported", "message": ""},
    ],
)
def test_malformed_model_plan_is_never_executable(client, body, service, bad):
    model_reply(service, bad)
    response = client.post(PLAN, headers=headers(client), json=body)
    assert response.status_code == 502
    assert response.json["code"] == "invalid_response" and "action" not in response.json


def test_truncation_multiple_calls_timeout_and_rate_limit(client, body, service):
    h = headers(client)
    choice = model_reply(service, {"kind": "plan", "changes": {}})
    choice["message"]["tool_calls"] *= 2
    assert client.post(PLAN, headers=h, json=body).status_code == 502
    choice = model_reply(service, {"kind": "plan", "changes": {}})
    choice["finish_reason"] = "length"
    truncated = client.post(PLAN, headers=h, json=body)
    assert truncated.status_code == 502
    assert "cut off" in truncated.json["message"]
    service.side_effect = requests.Timeout("secret")
    timeout = client.post(PLAN, headers=h, json=body)
    assert timeout.status_code == 504 and "secret" not in timeout.text
    service.side_effect = None
    model_reply(service, {"kind": "plan", "changes": {}})
    for _ in range(7):
        assert client.post(PLAN, headers=h, json=body).status_code == 200
    assert client.post(PLAN, headers=h, json=body).status_code == 429
    assert service.call_count == 10


def test_cube_exposure_proposal_keeps_environment_bindings_local(client, body, service):
    body["availableTools"] = ["time-geography", "stkde", "space-time-cube"]
    h = headers(client)
    changes = {
        "cubeMeasure": "dynamic_exposure",
        "exposureThreshold": 12.5,
        "maxGapMinutes": 10,
        "alignUserTime": True,
    }
    model_reply(service, {"kind": "plan", "changes": changes}, "propose_cube")
    reply = client.post(PLAN, headers=h, json=body)
    assert reply.status_code == 200
    action = reply.json["action"]
    options = action["options"]
    assert options["cubeMeasure"] == "dynamic_exposure"
    assert options["exposureThreshold"] == 12.5
    assert options["userIdField"] == "f2"
    assert options["alignUserTime"] is False
    assert "envField" not in options and "envDataset" not in options

    body.update(previous=action, question="Change the radius")
    model_reply(service, {"kind": "plan", "changes": {"maxMatchMeters": 500}}, "propose_cube")
    assert client.post(PLAN, headers=h, json=body).json["action"]["options"] == (
        options | {"maxMatchMeters": 500}
    )
    for key in ("envField", "envDataset"):
        model_reply(service, {"kind": "plan", "changes": {key: "local"}}, "propose_cube")
        assert client.post(PLAN, headers=h, json=body).status_code == 502
