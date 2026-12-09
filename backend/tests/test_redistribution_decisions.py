from datetime import UTC, date, datetime

from fastapi.testclient import TestClient

from app.models.analytics import RedistributionDecisionRequest
from app.services.redistribution import (
    ProposalDecisionOptions,
    apply_redistribution_decision,
    generate_redistribution_proposals,
)
from tests.redistribution_test_helpers import RedistStoreConfig, make_redist_store


def test_apply_decision_updates_batches_and_audit_log() -> None:
    store = make_redist_store(
        RedistStoreConfig(donor_stock=120, donor_expiry=date(2027, 6, 1), recipient_stock=5)
    )
    proposals = generate_redistribution_proposals(store)
    store.proposals = proposals
    prop = proposals[0]

    ts = datetime(2026, 12, 7, 15, 30, tzinfo=UTC)
    resp = apply_redistribution_decision(
        store,
        prop.id,
        RedistributionDecisionRequest(
            decision="approve",
            decided_by="dr.mehta",
            note="Dispatch cold van",
        ),
        ProposalDecisionOptions(decided_at=ts),
    )
    assert resp.status == "approved"
    assert resp.inventory_updated is True
    assert resp.decided_by == "dr.mehta"
    assert resp.decided_at == "2026-12-07T15:30:00Z"

    donor_total = sum(b.quantity for b in store.batches if b.facility_id == "FAC-DON")
    rec_total = sum(b.quantity for b in store.batches if b.facility_id == "FAC-REC")
    assert donor_total == 120 - prop.quantity
    assert rec_total == 5 + prop.quantity
    assert len(store.audit_log) == 1
    assert store.audit_log[0].decided_by == "dr.mehta"


def _fetch_challenge_med_x_proposal(client: TestClient) -> dict[str, object]:
    body = client.get("/api/redistribution?scenario=challenge").json()
    matches = [
        p
        for p in body["proposals"]
        if p["from_facility"] == "FAC-B"
        and p["to_facility"] == "FAC-A"
        and p["medicine"] == "MED-X"
    ]
    assert len(matches) == 1
    proposal: dict[str, object] = matches[0]
    assert proposal["status"] == "pending"
    assert int(str(proposal["quantity"])) > 0
    assert int(str(proposal["expiry_benefit"])) > 0
    return proposal


def test_challenge_redistribution_api_and_decision_flow(client: TestClient) -> None:
    proposal = _fetch_challenge_med_x_proposal(client)
    inv_before = client.get(
        "/api/inventory?scenario=challenge&facility_id=FAC-A&medicine_id=MED-X"
    ).json()
    assert inv_before["items"][0]["total_quantity"] == 5

    decide = client.post(
        f"/api/redistribution/{proposal['id']}/decision?scenario=challenge",
        headers={"X-Role": "pharmacist"},
        json={
            "decision": "approve",
            "decided_by": "ops.lead",
            "note": "Confirmed morning dispatch",
        },
    )
    assert decide.status_code == 200
    assert decide.json()["status"] == "approved"
    assert decide.json()["inventory_updated"] is True

    inv_after = client.get(
        "/api/inventory?scenario=challenge&facility_id=FAC-A&medicine_id=MED-X"
    ).json()
    assert inv_after["items"][0]["total_quantity"] == 5 + int(str(proposal["quantity"]))

    dup = client.post(
        f"/api/redistribution/{proposal['id']}/decision?scenario=challenge",
        headers={"X-Role": "pharmacist"},
        json={"decision": "reject"},
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "PROPOSAL_ALREADY_DECIDED"

    missing = client.post(
        "/api/redistribution/REDIST-999/decision?scenario=challenge",
        headers={"X-Role": "pharmacist"},
        json={"decision": "approve"},
    )
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "RESOURCE_NOT_FOUND"


def test_redistribution_reject_flow_keeps_stock_unchanged(
    client: TestClient,
) -> None:
    prop = client.get("/api/redistribution?scenario=challenge").json()["proposals"][0]
    inv_before = client.get(
        f"/api/inventory?scenario=challenge&facility_id={prop['to_facility']}&medicine_id={prop['medicine']}"
    ).json()["items"][0]["total_quantity"]

    rej = client.post(
        f"/api/redistribution/{prop['id']}/decision?scenario=challenge",
        headers={"X-Role": "pharmacist"},
        json={"decision": "reject", "decided_by": "chief.pharm", "note": "Vehicle unavailable"},
    )
    assert rej.status_code == 200
    assert rej.json()["status"] == "rejected"
    assert rej.json()["inventory_updated"] is False

    inv_after = client.get(
        f"/api/inventory?scenario=challenge&facility_id={prop['to_facility']}&medicine_id={prop['medicine']}"
    ).json()["items"][0]["total_quantity"]
    assert inv_after == inv_before

    audit = client.get("/api/redistribution?scenario=challenge").json()["audit_log"]
    assert len(audit) == 1
    assert audit[0]["decision"] == "reject"
    assert audit[0]["decided_by"] == "chief.pharm"

