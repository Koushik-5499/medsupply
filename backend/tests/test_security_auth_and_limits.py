import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from app.core.config import Settings
from app.main import create_app


def test_cors_rejects_wildcard_and_restricts_origins() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, allowed_origins="*")

    with pytest.raises(ValidationError):
        Settings(_env_file=None, allowed_origins="http://localhost:5173,*")

    app = create_app(
        Settings(_env_file=None, allowed_origins="http://localhost:5173")
    )
    with TestClient(app) as client:
        allowed = client.get(
            "/api/health", headers={"Origin": "http://localhost:5173"}
        )
        assert allowed.status_code == 200
        assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"

        disallowed = client.get(
            "/api/health", headers={"Origin": "https://evil.example"}
        )
        assert disallowed.status_code == 200
        assert "access-control-allow-origin" not in disallowed.headers


def test_security_headers_including_api_csp(client: TestClient) -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["x-frame-options"] == "DENY"
    assert res.headers["strict-transport-security"].startswith("max-age=63072000")
    assert res.headers["cross-origin-opener-policy"] == "same-origin"
    assert res.headers["x-permitted-cross-domain-policies"] == "none"
    assert res.headers["referrer-policy"] == "no-referrer"
    assert res.headers["cache-control"] == "no-store"
    assert "default-src 'none'" in res.headers["content-security-policy"]
    assert "frame-ancestors 'none'" in res.headers["content-security-policy"]


def test_x_api_key_enforcement() -> None:
    app = create_app(
        Settings(_env_file=None, api_shared_secret=SecretStr("top-secret-key"))
    )
    with TestClient(app) as client:
        assert (
            client.post(
                "/api/explain",
                json={"scenario": "challenge", "context_type": "forecast"},
            ).status_code
            == 401
        )
        assert (
            client.post(
                "/api/upload/inventory",
                files={
                    "file": (
                        "inv.csv",
                        b"facility_id,medicine_id,batch_id,quantity,expiry_date\n",
                        "text/csv",
                    )
                },
            ).status_code
            == 401
        )
        wrong_key = client.post(
            "/api/explain",
            headers={"X-API-Key": "wrong-secret-key"},
            json={"scenario": "challenge", "context_type": "forecast"},
        )
        assert wrong_key.status_code == 401
        assert wrong_key.json()["error"]["code"] == "UNAUTHORIZED"

        ok_explain = client.post(
            "/api/explain",
            headers={"X-API-Key": "top-secret-key"},
            json={
                "scenario": "challenge",
                "context_type": "forecast",
                "facility_id": "FAC-A",
                "medicine_id": "MED-X",
            },
        )
        assert ok_explain.status_code == 200


def test_pharmacist_role_enforcement() -> None:
    app = create_app(
        Settings(_env_file=None, api_shared_secret=SecretStr("top-secret-key"))
    )
    with TestClient(app) as client:
        missing_role = client.post(
            "/api/redistribution/REDIST-001/decision?scenario=challenge",
            headers={"X-API-Key": "top-secret-key"},
            json={"decision": "approve"},
        )
        assert missing_role.status_code == 403
        assert missing_role.json()["error"]["code"] == "FORBIDDEN"

        viewer_role = client.post(
            "/api/redistribution/REDIST-001/decision?scenario=challenge",
            headers={"X-API-Key": "top-secret-key", "X-Role": "viewer"},
            json={"decision": "approve"},
        )
        assert viewer_role.status_code == 403
        assert viewer_role.json()["error"]["code"] == "FORBIDDEN"

        pharmacist_role = client.post(
            "/api/redistribution/REDIST-001/decision?scenario=challenge",
            headers={"X-API-Key": "top-secret-key", "X-Role": "pharmacist"},
            json={"decision": "approve", "decided_by": "pharm.chief"},
        )
        assert pharmacist_role.status_code == 200


def test_stricter_rate_limits_on_explain_and_upload() -> None:
    app = create_app(
        Settings(
            _env_file=None,
            rate_limit="50/minute",
            explain_rate_limit="2/minute",
            upload_rate_limit="2/minute",
        )
    )
    with TestClient(app) as client:
        explain_body = {
            "scenario": "challenge",
            "context_type": "forecast",
            "facility_id": "FAC-A",
            "medicine_id": "MED-X",
        }
        assert client.post("/api/explain", json=explain_body).status_code == 200
        assert client.post("/api/explain", json=explain_body).status_code == 200
        blocked_explain = client.post("/api/explain", json=explain_body)
        assert blocked_explain.status_code == 429
        assert blocked_explain.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"

        valid_csv = (
            b"facility_id,medicine_id,batch_id,quantity,expiry_date\n"
            b"FAC-A,MED-X,BAT-1,10,2027-06-01\n"
        )
        assert (
            client.post(
                "/api/upload/inventory",
                files={"file": ("a.csv", valid_csv, "text/csv")},
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/api/upload/inventory",
                files={"file": ("b.csv", valid_csv, "text/csv")},
            ).status_code
            == 200
        )
        blocked_upload = client.post(
            "/api/upload/inventory",
            files={"file": ("c.csv", valid_csv, "text/csv")},
        )
        assert blocked_upload.status_code == 429
        assert blocked_upload.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"

