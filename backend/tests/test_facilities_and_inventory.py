from fastapi.testclient import TestClient


def test_facilities_challenge_scenario(client: TestClient) -> None:
    res = client.get("/api/facilities?scenario=challenge")
    assert res.status_code == 200
    data = res.json()

    assert data["scenario"] == "challenge"
    assert data["as_of_date"] == "2026-12-07"
    assert data["count"] == 3

    by_id = {f["facility_id"]: f for f in data["facilities"]}
    assert by_id["FAC-A"]["total_stock_units"] == 105
    assert by_id["FAC-A"]["critical_alerts"] == 1
    assert by_id["FAC-A"]["transit_hours"]["FAC-B"] == 1.5
    assert by_id["FAC-B"]["total_stock_units"] == 125
    assert by_id["FAC-B"]["cold_chain"] is True
    assert by_id["FAC-C"]["total_stock_units"] == 155


def test_facilities_extended_scenario(client: TestClient) -> None:
    res = client.get("/api/facilities?scenario=extended")
    assert res.status_code == 200
    data = res.json()

    assert data["count"] == 5
    cold_chain_count = sum(1 for f in data["facilities"] if f["cold_chain"])
    assert cold_chain_count == 3


def test_inventory_reproduces_exact_challenge_matrix_and_fefo_order(
    client: TestClient,
) -> None:
    res = client.get("/api/inventory?scenario=challenge")
    assert res.status_code == 200
    data = res.json()

    assert data["count"] == 9
    totals = {
        (item["medicine_id"], item["facility_id"]): item["total_quantity"]
        for item in data["items"]
    }
    assert totals == {
        ("MED-X", "FAC-A"): 5,
        ("MED-X", "FAC-B"): 100,
        ("MED-X", "FAC-C"): 20,
        ("MED-Y", "FAC-A"): 80,
        ("MED-Y", "FAC-B"): 10,
        ("MED-Y", "FAC-C"): 15,
        ("MED-Z", "FAC-A"): 20,
        ("MED-Z", "FAC-B"): 15,
        ("MED-Z", "FAC-C"): 120,
    }

    # Verify FEFO batch sorting for Facility B Medicine X
    fac_b_x = next(
        item
        for item in data["items"]
        if item["facility_id"] == "FAC-B" and item["medicine_id"] == "MED-X"
    )
    assert fac_b_x["earliest_expiry_date"] == "2026-12-22"
    assert [b["batch_id"] for b in fac_b_x["batches"]] == ["BAT-BX-01", "BAT-BX-02"]
    assert fac_b_x["batches"][0]["days_to_expiry"] == 15


def test_inventory_filters_and_extended_cold_chain(client: TestClient) -> None:
    filtered = client.get(
        "/api/inventory?scenario=challenge&facility_id=FAC-A&medicine_id=MED-X"
    )
    assert filtered.status_code == 200
    assert filtered.json()["count"] == 1
    assert filtered.json()["items"][0]["total_quantity"] == 5

    ext_cold = client.get("/api/inventory?scenario=extended&medicine_id=MED-06")
    assert ext_cold.status_code == 200
    cold_items = ext_cold.json()["items"]
    assert len(cold_items) == 3
    assert all(item["cold_chain_required"] is True for item in cold_items)
    assert {item["facility_id"] for item in cold_items} == {"FAC-01", "FAC-02", "FAC-05"}


def test_invalid_scenario_returns_contract_error_envelope(client: TestClient) -> None:
    not_uploaded = client.get("/api/inventory?scenario=uploaded")
    assert not_uploaded.status_code == 404
    err = not_uploaded.json()["error"]
    assert err["code"] == "INVALID_SCENARIO"

    bad_param = client.get("/api/facilities?scenario=unknown")
    assert bad_param.status_code == 422
    assert bad_param.json()["error"]["code"] == "INVALID_QUERY_PARAM"
