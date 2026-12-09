import logging
import time

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.config import Settings
from app.core.logging import configure_logging
from app.main import create_app
from app.services import ai_explainer
from app.services.ai_explainer import _GeminiExplainPayload, clear_explain_cache
from tests.explain_test_helpers import make_single_action_payload


@pytest.fixture(autouse=True)
def _reset_explain_cache() -> None:
    clear_explain_cache()


def test_hallucinated_facility_falls_back_without_logging_secrets(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    secret_token = "synthetic-secret-never-log-98765"
    configure_logging(level="INFO", secrets_to_redact=(secret_token,))

    def hallucinating_call(**_kwargs: object) -> _GeminiExplainPayload:
        return make_single_action_payload(
            facility_id="FAC-DOES-NOT-EXIST",
            facility_name="Fake Clinic",
            why_text="Hallucinated facility FAC-DOES-NOT-EXIST in explanation output.",
        )

    monkeypatch.setattr(ai_explainer, "_invoke_gemini_sync", hallucinating_call)
    settings = Settings(
        _env_file=None,
        gemini_api_key=SecretStr(secret_token),
        ai_timeout_seconds=0.1,
    )
    app = create_app(settings)
    with caplog.at_level(logging.INFO, logger="medsupply"), TestClient(app) as tc:
        res = tc.post(
            "/api/explain",
            json={
                "scenario": "challenge",
                "context_type": "forecast",
                "facility_id": "FAC-A",
                "medicine_id": "MED-X",
            },
        )
        assert res.status_code == 200
        assert res.json()["source"] == "rules"

    assert secret_token not in caplog.text
    assert "<facts>" not in caplog.text


def test_gemini_timeout_and_sdk_error_fall_back_to_rules(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def slow_call(**_kwargs: object) -> _GeminiExplainPayload:
        time.sleep(0.25)
        raise RuntimeError("Should time out before returning")

    monkeypatch.setattr(ai_explainer, "_invoke_gemini_sync", slow_call)
    settings = Settings(
        _env_file=None,
        gemini_api_key=SecretStr("synthetic-secret"),
        ai_timeout_seconds=0.1,
    )
    with TestClient(create_app(settings)) as tc:
        res_timeout = tc.post(
            "/api/explain",
            json={
                "scenario": "challenge",
                "context_type": "forecast",
                "facility_id": "FAC-A",
                "medicine_id": "MED-X",
            },
        )
        assert res_timeout.status_code == 200
        assert res_timeout.json()["source"] == "rules"

    clear_explain_cache()

    def broken_call(**_kwargs: object) -> _GeminiExplainPayload:
        raise ValueError("Malformed JSON returned by model")

    monkeypatch.setattr(ai_explainer, "_invoke_gemini_sync", broken_call)
    err_app = create_app(
        Settings(_env_file=None, gemini_api_key=SecretStr("synthetic-key"))
    )
    with TestClient(err_app) as c:
        res = c.post(
            "/api/explain",
            json={
                "scenario": "challenge",
                "context_type": "expiry",
                "batch_id": "BAT-BX-01",
                "question": "Check batch wastage risk",
            },
        )
        assert res.status_code == 200
        assert res.json()["source"] == "rules"
        assert "BAT-BX-01" in res.json()["why_it_happens"]


def test_hallucinated_action_reference_id_downgrades_to_rules(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def bad_ref_call(**_kwargs: object) -> _GeminiExplainPayload:
        return make_single_action_payload(
            facility_id="FAC-A",
            facility_name="Facility A — Primary Health Clinic",
            reference_id="REDIST-HALLUCINATED-999",
        )

    monkeypatch.setattr(ai_explainer, "_invoke_gemini_sync", bad_ref_call)
    app = create_app(Settings(_env_file=None, gemini_api_key=SecretStr("synthetic-token")))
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
        body = res.json()
        assert body["source"] == "rules"
        assert all(
            act.get("reference_id") != "REDIST-HALLUCINATED-999"
            for act in body["recommended_actions"]
        )

