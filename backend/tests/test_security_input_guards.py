import logging
from pathlib import Path

import pytest
from fastapi import APIRouter
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_decision_rate_limit_and_control_char_sanitization() -> None:
    app = create_app(Settings(_env_file=None, decision_rate_limit="2/minute"))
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
    assert "secret_echo_probe" not in extra_field.text

    bad_query = client.get("/api/forecast?facility_id=FAC-A%20DROP%20TABLE")
    assert bad_query.status_code == 422
    assert bad_query.json()["error"]["code"] == "INVALID_QUERY_PARAM"


@pytest.mark.parametrize(
    ("filename", "payload", "content_type"),
    [
        ("payload.html", b"<b>hi</b>", "text/csv"),
        (
            "inventory.csv",
            b"facility_id,medicine_id,batch_id,quantity,expiry_date\nFAC-A,MED-X,B1,10,2027-01-01\n",
            "application/json",
        ),
        ("big.csv", b"a" * (1024 * 1024 + 10), "text/csv"),
        (
            "many.csv",
            (
                "facility_id,medicine_id,batch_id,quantity,expiry_date\n"
                + "\n".join(f"FAC-A,MED-X,BAT-{i},5,2027-06-01" for i in range(4))
                + "\n"
            ).encode("utf-8"),
            "text/csv",
        ),
    ],
)
def test_csv_upload_envelope_limits_rejected(
    filename: str, payload: bytes, content_type: str
) -> None:
    app = create_app(
        Settings(
            _env_file=None,
            max_upload_bytes=1024 * 1024,
            max_upload_rows=3,
            upload_rate_limit="30/minute",
        )
    )
    with TestClient(app) as client:
        resp = client.post(
            "/api/upload/inventory",
            files={"file": (filename, payload, content_type)},
        )
        assert resp.status_code == 422


def test_csv_formula_injection_prefixes_rejected() -> None:
    app = create_app(Settings(_env_file=None, upload_rate_limit="30/minute"))
    with TestClient(app) as client:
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
        assert res.json() == {
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected internal server error occurred.",
            }
        }
        assert "Traceback" not in res.text
        assert "sensitive internal connection string" not in res.text

    assert "Traceback" not in caplog.text
    assert "sensitive internal connection string" not in caplog.text

