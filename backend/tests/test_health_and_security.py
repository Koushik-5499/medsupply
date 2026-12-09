import logging
from pathlib import Path

import pytest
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


def test_secret_redaction_in_logger(caplog: pytest.LogCaptureFixture) -> None:
    logger = configure_logging(level="INFO", secrets_to_redact=("secret-xyz-123",))
    with caplog.at_level(logging.INFO, logger="medsupply"):
        logger.info("Attempted call with key secret-xyz-123 failed")

    assert "secret-xyz-123" not in caplog.text
    assert "[REDACTED]" in caplog.text


def test_single_origin_spa_serving_and_path_traversal_protection(tmp_path: Path) -> None:
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<html><body>MedSupply SPA</body></html>", encoding="utf-8")
    (assets_dir / "app-123.js").write_text("console.log('ok');", encoding="utf-8")
    (tmp_path / "outside.txt").write_text("do not leak", encoding="utf-8")

    app = create_app(Settings(_env_file=None, frontend_dist_dir=dist_dir))
    with TestClient(app) as spa_client:
        root_res = spa_client.get("/")
        assert root_res.status_code == 200
        assert "MedSupply SPA" in root_res.text
        assert "script-src 'self'" in root_res.headers["content-security-policy"]
        assert root_res.headers["referrer-policy"] == "strict-origin-when-cross-origin"
        assert root_res.headers["cache-control"] == "no-cache"

        # Client-side route falls back cleanly to index.html
        route_res = spa_client.get("/redistribution")
        assert route_res.status_code == 200
        assert "MedSupply SPA" in route_res.text

        # Static asset receives immutable cache header
        asset_res = spa_client.get("/assets/app-123.js")
        assert asset_res.status_code == 200
        assert "immutable" in asset_res.headers["cache-control"]

        # Unknown /api/* routes return JSON 404 (never index.html) and keep strict API CSP
        api_404 = spa_client.get("/api/does-not-exist")
        assert api_404.status_code == 404
        assert api_404.json()["error"]["code"] == "RESOURCE_NOT_FOUND"
        assert "default-src 'none'" in api_404.headers["content-security-policy"]

        # Traversal attempts cannot escape dist_dir
        traversal = spa_client.get("/../outside.txt")
        assert "do not leak" not in traversal.text
