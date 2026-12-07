from fastapi.testclient import TestClient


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
