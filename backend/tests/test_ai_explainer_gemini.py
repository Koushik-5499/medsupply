import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.config import Settings
from app.main import create_app
from app.services import ai_explainer
from app.services.ai_explainer import _GeminiExplainPayload, clear_explain_cache
from app.services.gemini_client import resolve_use_vertexai
from tests.explain_test_helpers import (
    make_single_action_payload,
    make_valid_gemini_payload,
)


@pytest.fixture(autouse=True)
def _reset_explain_cache() -> None:
    clear_explain_cache()


def test_mocked_gemini_structured_success_and_caching(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []

    def fake_gemini_call(
        *,
        api_key: str,
        model_name: str,
        user_prompt: str,
        server_timeout_ms: int,
    ) -> _GeminiExplainPayload:
        del api_key, user_prompt, server_timeout_ms
        calls.append(model_name)
        return make_valid_gemini_payload()

    monkeypatch.setattr(ai_explainer, "_invoke_gemini_sync", fake_gemini_call)
    app = create_app(
        Settings(_env_file=None, gemini_api_key=SecretStr("test-synthetic-token"))
    )
    payload = {
        "scenario": "challenge",
        "context_type": "redistribution",
        "facility_id": "FAC-A",
        "medicine_id": "MED-X",
    }

    with TestClient(app) as ai_client:
        first = ai_client.post("/api/explain", json=payload)
        assert first.status_code == 200
        assert first.json()["source"] == "ai"
        assert calls == ["gemini-2.5-flash"]

        second = ai_client.post("/api/explain", json=payload)
        assert second.status_code == 200
        assert second.json()["source"] == "ai"
        assert len(calls) == 1

        approve = ai_client.post(
            "/api/redistribution/REDIST-001/decision?scenario=challenge",
            headers={"X-Role": "pharmacist"},
            json={"decision": "approve", "decided_by": "test.user"},
        )
        assert approve.status_code == 200
        third = ai_client.post("/api/explain", json=payload)
        assert third.status_code == 200
        assert len(calls) == 2


def test_deprecated_model_retries_fallback_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    attempted_models: list[str] = []

    def deprecation_then_ok(
        *,
        api_key: str,
        model_name: str,
        user_prompt: str,
        server_timeout_ms: int,
    ) -> _GeminiExplainPayload:
        del api_key, user_prompt, server_timeout_ms
        attempted_models.append(model_name)
        if model_name == "gemini-2.5-flash":
            raise RuntimeError(
                "404 NOT_FOUND: models/gemini-2.5-flash is no longer available to new users."
            )
        return make_single_action_payload(
            facility_id="FAC-A",
            facility_name="Facility A — Primary Health Clinic",
            reference_id="REDIST-001",
        )

    monkeypatch.setattr(ai_explainer, "_invoke_gemini_sync", deprecation_then_ok)
    app = create_app(
        Settings(_env_file=None, gemini_api_key=SecretStr("synthetic-key"))
    )
    with TestClient(app) as c:
        dep_res = c.post(
            "/api/explain",
            json={
                "scenario": "challenge",
                "context_type": "forecast",
                "facility_id": "FAC-A",
                "medicine_id": "MED-X",
            },
        )
        assert dep_res.status_code == 200
        assert dep_res.json()["source"] == "ai"
        assert attempted_models == ["gemini-2.5-flash", "gemini-3.5-flash-lite"]


def test_extended_procurement_and_network_rules_contexts() -> None:
    with TestClient(create_app(Settings(_env_file=None))) as rules_client:
        proc_exp = rules_client.post(
            "/api/explain",
            json={
                "scenario": "extended",
                "context_type": "procurement",
                "question": "Which supplier reorder is needed urgently?",
            },
        )
        assert proc_exp.status_code == 200
        assert proc_exp.json()["source"] == "rules"

        net_exp = rules_client.post(
            "/api/explain",
            json={
                "scenario": "extended",
                "context_type": "network",
                "question": "Give network overview",
            },
        )
        assert net_exp.status_code == 200
        assert net_exp.json()["source"] == "rules"


def test_resolve_use_vertexai_detects_key_type(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("GEMINI_USE_VERTEXAI", raising=False)
    assert resolve_use_vertexai("AQ.synthetic-aistudio-key") is False
    assert resolve_use_vertexai("AIzaSyntheticDeveloperKey") is False
    monkeypatch.setenv("GEMINI_USE_VERTEXAI", "true")
    assert resolve_use_vertexai("AQ.synthetic-express-key") is True
    assert resolve_use_vertexai("AIzaSyntheticDeveloperKey", explicit_override=False) is False


def test_quota_exhausted_retries_fallback_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ai_explainer.clear_deprecated_models()
    attempted_models: list[str] = []

    def quota_then_ok(
        *,
        api_key: str,
        model_name: str,
        user_prompt: str,
        server_timeout_ms: int,
    ) -> _GeminiExplainPayload:
        del api_key, user_prompt, server_timeout_ms
        attempted_models.append(model_name)
        if model_name == "gemini-2.5-flash":
            raise RuntimeError("429 RESOURCE_EXHAUSTED: Quota exceeded")
        return make_single_action_payload(
            facility_id="FAC-A",
            facility_name="Facility A — Primary Health Clinic",
            reference_id="REDIST-001",
        )

    monkeypatch.setattr(ai_explainer, "_invoke_gemini_sync", quota_then_ok)
    app = create_app(
        Settings(_env_file=None, gemini_api_key=SecretStr("synthetic-key"))
    )
    with TestClient(app) as c:
        res = c.post(
            "/api/explain",
            json={
                "scenario": "challenge",
                "context_type": "forecast",
                "facility_id": "FAC-A",
                "medicine_id": "MED-X",
            },
        )
        assert res.status_code == 200
        assert res.json()["source"] == "ai"
        assert attempted_models == ["gemini-2.5-flash", "gemini-3.5-flash-lite"]


