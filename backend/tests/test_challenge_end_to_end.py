from fastapi.testclient import TestClient


def test_challenge_example_end_to_end_workflow(client: TestClient) -> None:
    """
    Prove the end-to-end Challenge Example scenario:
    1. Facility A runs out of Medicine X in ~4 days (critical).
    2. Facility B holds surplus Medicine X with units likely to expire in BAT-BX-01.
    3. Redistribution proposes transferring Medicine X from B -> A without breaching safety stock.
    4. Procurement skips ordering Medicine X for Facility A because transfer B -> A covers it.
    5. Approving the transfer as pharmacist resolves Facility A's critical shortage and logs audit.
    6. Explainer generates a grounded explanation referencing the full decision chain.
    """
    # Step 1: Forecast shows FAC-A / MED-X critical (~4 days)
    fc_body = client.get("/api/forecast?scenario=challenge").json()
    fac_a_med_x = next(
        f
        for f in fc_body["forecasts"]
        if f["facility_id"] == "FAC-A" and f["medicine_id"] == "MED-X"
    )
    assert fac_a_med_x["current_stock"] == 5
    assert 3.5 <= fac_a_med_x["days_to_stockout"] <= 4.3
    assert fac_a_med_x["risk_level"] == "critical"

    # Step 2: Expiry shows FAC-B holds surplus MED-X with expiring BAT-BX-01
    exp_body = client.get("/api/expiry?scenario=challenge").json()
    bat_bx = next(b for b in exp_body["batches"] if b["batch_id"] == "BAT-BX-01")
    assert bat_bx["facility_id"] == "FAC-B"
    assert bat_bx["medicine_id"] == "MED-X"
    assert bat_bx["units_likely_to_expire"] >= 14

    # Step 3: Redistribution proposes FAC-B -> FAC-A transfer of MED-X with all 5 checks passing
    red_body = client.get("/api/redistribution?scenario=challenge").json()
    transfer = next(
        p
        for p in red_body["proposals"]
        if p["from_facility"] == "FAC-B"
        and p["to_facility"] == "FAC-A"
        and p["medicine"] == "MED-X"
    )
    assert transfer["status"] == "pending"
    assert transfer["expiry_benefit"] >= 14
    assert len(transfer["constraint_checks"]) == 5
    assert all(check["passed"] for check in transfer["constraint_checks"])

    # Step 4: Procurement skips FAC-A / MED-X because incoming FAC-B transfer covers reorder point
    proc_body = client.get("/api/procurement?scenario=challenge").json()
    assert not any(
        r["facility_id"] == "FAC-A" and r["medicine_id"] == "MED-X"
        for r in proc_body["recommendations"]
    )
    skipped_ax = next(
        s
        for s in proc_body["skipped_recommendations"]
        if s["facility_id"] == "FAC-A" and s["medicine_id"] == "MED-X"
    )
    assert skipped_ax["incoming_transfer_units"] == transfer["quantity"]

    # Step 5: Approve B -> A transfer as pharmacist and verify forecast risk drops to low
    decide = client.post(
        f"/api/redistribution/{transfer['id']}/decision?scenario=challenge",
        headers={"X-Role": "pharmacist"},
        json={"decision": "approve", "decided_by": "pharmacist.e2e"},
    )
    assert decide.status_code == 200
    assert decide.json()["inventory_updated"] is True

    after_fc = client.get(
        "/api/forecast?scenario=challenge&facility_id=FAC-A&medicine_id=MED-X"
    ).json()["forecasts"][0]
    assert after_fc["current_stock"] == 5 + transfer["quantity"]
    assert after_fc["days_to_stockout"] > 14.0
    assert after_fc["risk_level"] == "low"

    # Step 6: Explanation remains grounded in post-decision facts
    exp_res = client.post(
        "/api/explain",
        json={
            "scenario": "challenge",
            "context_type": "redistribution",
            "facility_id": "FAC-A",
            "medicine_id": "MED-X",
        },
    )
    assert exp_res.status_code == 200
    exp_json = exp_res.json()
    assert "Facility A" in exp_json["summary"]
    assert "authorised personnel" in exp_json["why_it_happens"].lower()

