import logging

from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.config import Settings
from app.core.logging import configure_logging
from app.main import create_app


def test_health_endpoint_contract(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    payload = response.json()

    assert payload["status"] == "ok"
    assert payload["service"] == "medsupply-api"
    assert payload["as_of_date"] == "2026-12-07"
    assert payload["active_scenario"] == "challenge"
    assert payload["available_scenarios"] == ["challenge", "extended"]
    assert payload["data_mode"] == "simulated"
    assert payload["ai_provider"] == {
        "configured": False,
        "model": None,
        "fallback_mode": "rules",
    }
    assert "timestamp" in payload

    # Security headers enforced on /api responses
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["cache-control"] == "no-store"


def test_openapi_docs_served(client: TestClient) -> None:
    docs_res = client.get("/docs")
    assert docs_res.status_code == 200
    assert "Swagger UI" in docs_res.text

    schema_res = client.get("/openapi.json")
    assert schema_res.status_code == 200
    paths = schema_res.json()["paths"]
    assert "/api/health" in paths
    assert "/api/facilities" in paths
    assert "/api/inventory" in paths
    assert "/api/upload/inventory" in paths


def test_shared_secret_enforcement_when_configured() -> None:
    app = create_app(Settings(api_shared_secret=SecretStr("super-secret-value")))
    with TestClient(app) as sec_client:
        # /api/health remains open
        assert sec_client.get("/api/health").status_code == 200

        # Protected endpoints reject missing or wrong secret
        unauth = sec_client.get("/api/facilities")
        assert unauth.status_code == 401
        assert unauth.json()["error"]["code"] == "UNAUTHORIZED"

        # Valid X-API-Secret or Bearer succeeds
        ok_header = sec_client.get(
            "/api/facilities", headers={"X-API-Secret": "super-secret-value"}
        )
        assert ok_header.status_code == 200

        ok_bearer = sec_client.get(
            "/api/inventory", headers={"Authorization": "Bearer super-secret-value"}
        )
        assert ok_bearer.status_code == 200


def test_secret_redaction_in_logger(caplog) -> None:
    logger = configure_logging(level="INFO", secrets_to_redact=("secret-xyz-123",))
    with caplog.at_level(logging.INFO, logger="medsupply"):
        logger.info("Attempted call with key secret-xyz-123 failed")

    assert "secret-xyz-123" not in caplog.text
    assert "[REDACTED]" in caplog.text
