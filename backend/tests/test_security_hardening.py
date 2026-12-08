import logging
from pathlib import Path

import pytest
from fastapi import APIRouter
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


def test_x_api_key_and_pharmacist_role_enforcement() -> None:
    app = create_app(
        Settings(_env_file=None, api_shared_secret=SecretStr("top-secret-key"))
    )
    with TestClient(app) as client:
        # AI and mutating routes require X-API-Key
        no_key_explain = client.post(
            "/api/explain",
            json={"scenario": "challenge", "context_type": "forecast"},
        )
        assert no_key_explain.status_code == 401

        no_key_upload = client.post(
            "/api/upload/inventory",
            files={"file": ("inv.csv", b"facility_id,medicine_id,batch_id,quantity,expiry_date\n", "text/csv")},
        )
        assert no_key_upload.status_code == 401

        wrong_key_explain = client.post(
            "/api/explain",
            headers={"X-API-Key": "wrong-secret-key"},
            json={"scenario": "challenge", "context_type": "forecast"},
        )
        assert wrong_key_explain.status_code == 401
        assert wrong_key_explain.json()["error"]["code"] == "UNAUTHORIZED"

        # Valid X-API-Key reaches explain endpoint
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

        # Missing or viewer role cannot decide transfers (403)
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

        # Pharmacist role succeeds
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


def test_decision_rate_limit_and_control_char_sanitization() -> None:
    app = create_app(
        Settings(
            _env_file=None,
            decision_rate_limit="2/minute",
        )
    )
    with TestClient(app) as client:
        ok1 = client.post(
            "/api/redistribution/REDIST-001/decision?scenario=challenge",
            headers={"X-Role": "pharmacist"},
            json={
                "decision": "approve",
                "decided_by": "chief\x00\npharm",
                "note": "Urgent\x07\x1b restock",
            },
        )
        assert ok1.status_code == 200
        body1 = ok1.json()
        assert "\x00" not in body1["decided_by"]
        assert "\x07" not in body1["note"]

        ok2 = client.post(
            "/api/redistribution/REDIST-002/decision?scenario=challenge",
            headers={"X-Role": "pharmacist"},
            json={"decision": "reject"},
        )
        assert ok2.status_code == 200

        blocked = client.post(
            "/api/redistribution/REDIST-003/decision?scenario=challenge",
            headers={"X-Role": "pharmacist"},
            json={"decision": "reject"},
        )
        assert blocked.status_code == 429
        assert blocked.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"


def test_unknown_fields_and_invalid_query_params_rejected(client: TestClient) -> None:
    extra_field = client.post(
        "/api/explain",
        json={
            "scenario": "challenge",
            "context_type": "forecast",
            "facility_id": "FAC-A",
            "unexpected_field": "secret_echo_probe",
        },
    )
    assert extra_field.status_code == 422
    assert extra_field.json()["error"]["code"] == "INVALID_QUERY_PARAM"
    # Validation error must not echo raw user payload values
    assert "secret_echo_probe" not in extra_field.text

    bad_query = client.get("/api/forecast?facility_id=FAC-A%20DROP%20TABLE")
    assert bad_query.status_code == 422
    assert bad_query.json()["error"]["code"] == "INVALID_QUERY_PARAM"


def test_csv_upload_extension_content_type_size_rows_and_formula_injection() -> None:
    app = create_app(
        Settings(
            _env_file=None,
            max_upload_bytes=1024 * 1024,
            max_upload_rows=3,
            upload_rate_limit="30/minute",
        )
    )
    with TestClient(app) as client:
        # Wrong file extension
        bad_ext = client.post(
            "/api/upload/inventory",
            files={"file": ("payload.html", b"<b>hi</b>", "text/csv")},
        )
        assert bad_ext.status_code == 422

        # Disallowed MIME type
        bad_mime = client.post(
            "/api/upload/inventory",
            files={
                "file": (
                    "inventory.csv",
                    b"facility_id,medicine_id,batch_id,quantity,expiry_date\nFAC-A,MED-X,B1,10,2027-01-01\n",
                    "application/json",
                )
            },
        )
        assert bad_mime.status_code == 422

        # Exceeds 1 MB size limit
        oversized = client.post(
            "/api/upload/inventory",
            files={
                "file": ("big.csv", b"a" * (1024 * 1024 + 10), "text/csv")
            },
        )
        assert oversized.status_code == 422

        # Exceeds configured row limit (max_upload_rows=3)
        too_many_rows = (
            "facility_id,medicine_id,batch_id,quantity,expiry_date\n"
            + "\n".join(f"FAC-A,MED-X,BAT-{i},5,2027-06-01" for i in range(4))
            + "\n"
        ).encode("utf-8")
        over_rows = client.post(
            "/api/upload/inventory",
            files={"file": ("many.csv", too_many_rows, "text/csv")},
        )
        assert over_rows.status_code == 422

        # Formula injection prefixes (=, +, -, @) blocked clearly
        for prefix in ("=CMD|'/C calc'!A0", "+2+5", "-cmd", "@SUM(1+1)"):
            payload = (
                "facility_id,medicine_id,batch_id,quantity,expiry_date\n"
                f"{prefix},MED-X,BAT-1,10,2027-06-01\n"
            ).encode()
            inj = client.post(
                "/api/upload/inventory",
                files={"file": ("inj.csv", payload, "text/csv")},
            )
            assert inj.status_code == 422
            assert "formula injection" in inj.text.lower()


def test_unhandled_exceptions_return_generic_error_without_stack_trace(
    caplog: pytest.LogCaptureFixture,
    tmp_path: Path,
) -> None:
    app = create_app(Settings(_env_file=None, frontend_dist_dir=tmp_path / "no-dist"))
    probe_router = APIRouter()

    @probe_router.get("/boom")
    async def trigger_boom() -> dict[str, str]:
        raise RuntimeError("sensitive internal connection string leaked here")

    app.include_router(probe_router, prefix="/api")

    with (
        caplog.at_level(logging.INFO, logger="medsupply"),
        TestClient(app, raise_server_exceptions=False) as client,
    ):
        res = client.get("/api/boom")
        assert res.status_code == 500
        body = res.json()
        assert body == {
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected internal server error occurred.",
            }
        }
        assert "Traceback" not in res.text
        assert "sensitive internal connection string" not in res.text

    assert "Traceback" not in caplog.text
    assert "sensitive internal connection string" not in caplog.text
