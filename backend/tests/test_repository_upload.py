from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_upload_inventory_replaces_uploaded_scenario_and_updates_health(
    client: TestClient,
) -> None:
    csv_body = (
        "facility_id,medicine_id,batch_id,quantity,expiry_date,received_date\n"
        "FAC-A,MED-X,UP-01,42,2027-06-01,2026-12-01\n"
        "FAC-NEW,MED-NEW,UP-02,18,2027-03-15,\n"
    )
    res = client.post(
        "/api/upload/inventory",
        files={"file": ("custom_inventory.csv", csv_body.encode("utf-8"), "text/csv")},
        data={"scenario_name": "uploaded"},
    )
    assert res.status_code == 200
    payload = res.json()

    assert payload["scenario"] == "uploaded"
    assert payload["filename"] == "custom_inventory.csv"
    assert payload["rows_processed"] == 2
    assert payload["rows_accepted"] == 2
    assert payload["rows_rejected"] == 0
    assert payload["facilities_count"] == 2
    assert payload["medicines_count"] == 2
    assert payload["total_units"] == 60
    assert len(payload["warnings"]) == 1

    health = client.get("/api/health").json()
    assert health["active_scenario"] == "uploaded"
    assert "uploaded" in health["available_scenarios"]

    inv = client.get("/api/inventory?scenario=uploaded").json()
    assert inv["count"] == 2


def test_upload_inventory_rejects_malformed_csvs(client: TestClient) -> None:
    missing_col = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "bad.csv",
                b"facility_id,medicine_id\nFAC-A,MED-X\n",
                "text/csv",
            )
        },
    )
    assert missing_col.status_code == 422
    err = missing_col.json()["error"]
    assert err["code"] == "INVALID_CSV_FORMAT"
    assert "expiry_date" in err["details"]["missing_columns"]

    negative_qty = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "neg.csv",
                b"facility_id,medicine_id,batch_id,quantity,expiry_date\nFAC-A,MED-X,B1,-5,2027-01-01\n",
                "text/csv",
            )
        },
    )
    assert negative_qty.status_code == 422
    assert negative_qty.json()["error"]["code"] == "INVALID_CSV_FORMAT"

    bad_date = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "bad_date.csv",
                b"facility_id,medicine_id,batch_id,quantity,expiry_date\nFAC-A,MED-X,B1,10,2027-02-30\n",
                "text/csv",
            )
        },
    )
    assert bad_date.status_code == 422
    assert bad_date.json()["error"]["code"] == "INVALID_CSV_FORMAT"


def test_upload_inventory_blocks_seeded_scenario_overwrite_and_csv_anomalies() -> None:
    app = create_app(Settings(_env_file=None, upload_rate_limit="60/minute"))
    with TestClient(app) as client:
        _run_csv_anomaly_assertions(client)


def _run_csv_anomaly_assertions(client: TestClient) -> None:
    before_inv = client.get("/api/inventory?scenario=challenge").json()["count"]

    for protected in ("challenge", "extended"):
        res = client.post(
            "/api/upload/inventory",
            files={
                "file": (
                    "override.csv",
                    b"facility_id,medicine_id,batch_id,quantity,expiry_date\nFAC-A,MED-X,OVR-1,999,2027-06-01\n",
                    "text/csv",
                )
            },
            data={"scenario_name": protected},
        )
        assert res.status_code == 422
        assert res.json()["error"]["code"] == "INVALID_QUERY_PARAM"

    after_inv = client.get("/api/inventory?scenario=challenge").json()["count"]
    assert after_inv == before_inv

    dup_header = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "dup_col.csv",
                (
                    b"facility_id,medicine_id,batch_id,quantity,expiry_date,quantity\n"
                    b"FAC-A,MED-X,B1,10,2027-06-01,10\n"
                ),
                "text/csv",
            )
        },
    )
    assert dup_header.status_code == 422
    assert "duplicate column" in dup_header.text.lower()

    empty_header = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "empty_col.csv",
                (
                    b"facility_id,medicine_id,batch_id,quantity,expiry_date,\n"
                    b"FAC-A,MED-X,B1,10,2027-06-01,extra\n"
                ),
                "text/csv",
            )
        },
    )
    assert empty_header.status_code == 422
    assert "empty or duplicate column" in empty_header.text.lower()

    overflow_col = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "overflow.csv",
                (
                    b"facility_id,medicine_id,batch_id,quantity,expiry_date\n"
                    b"FAC-A,MED-X,B1,10,2027-06-01,unexpected_extra\n"
                ),
                "text/csv",
            )
        },
    )
    assert overflow_col.status_code == 422
    assert "more columns than defined" in overflow_col.text.lower()

    overflow_formula = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "overflow_inj.csv",
                (
                    b"facility_id,medicine_id,batch_id,quantity,expiry_date\n"
                    b"FAC-A,MED-X,B1,10,2027-06-01,=HYPERLINK(\"http://evil\")\n"
                ),
                "text/csv",
            )
        },
    )
    assert overflow_formula.status_code == 422
    assert "formula injection" in overflow_formula.text.lower()

    dup_batch = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "dup_batch.csv",
                (
                    b"facility_id,medicine_id,batch_id,quantity,expiry_date\n"
                    b"FAC-A,MED-X,BAT-DUP,10,2027-06-01\n"
                    b"FAC-A,MED-X,BAT-DUP,15,2027-07-01\n"
                ),
                "text/csv",
            )
        },
    )
    assert dup_batch.status_code == 422
    assert "duplicate batch" in dup_batch.text.lower()

    bad_utf8 = client.post(
        "/api/upload/inventory",
        files={"file": ("utf8.csv", b"\xff\xfe\x00invalid", "text/csv")},
    )
    assert bad_utf8.status_code == 422
    assert "utf-8" in bad_utf8.text.lower()

    header_only = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "empty_rows.csv",
                b"facility_id,medicine_id,batch_id,quantity,expiry_date\n\n",
                "text/csv",
            )
        },
    )
    assert header_only.status_code == 422
    assert "at least one" in header_only.text.lower()

    bad_received = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "bad_rec.csv",
                b"facility_id,medicine_id,batch_id,quantity,expiry_date,received_date\nFAC-A,MED-X,B1,10,2027-06-01,not-a-date\n",
                "text/csv",
            )
        },
    )
    assert bad_received.status_code == 422
    assert "received_date" in bad_received.text.lower() or "invalid iso date" in bad_received.text.lower()

    tab_formula = client.post(
        "/api/upload/inventory",
        files={
            "file": (
                "tab_inj.csv",
                b"facility_id,medicine_id,batch_id,quantity,expiry_date\n\tFAC-A,MED-X,B1,10,2027-06-01\n",
                "text/csv",
            )
        },
    )
    assert tab_formula.status_code == 422
    assert "formula injection" in tab_formula.text.lower()

    for bad_name, bad_payload in (
        ("empty.csv", b""),
        ("blank_col.csv", b"facility_id,,batch_id,quantity,expiry_date\n"),
        ("dup_col.csv", b"facility_id,facility_id,batch_id,quantity,expiry_date\n"),
        ("wide.csv", (",".join(f"c{i}" for i in range(26)) + "\n").encode("utf-8")),
    ):
        resp = client.post(
            "/api/upload/inventory",
            files={"file": (bad_name, bad_payload, "text/csv")},
        )
        assert resp.status_code == 422


