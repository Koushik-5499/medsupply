from datetime import UTC, date, datetime

from fastapi.testclient import TestClient

from app.data.records import (
    BatchRecord,
    ConsumptionRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
)
from app.models.analytics import RedistributionDecisionRequest
from app.services.forecasting import RiskThresholds
from app.services.redistribution import (
    ProposalDecisionOptions,
    RedistributionConfig,
    apply_redistribution_decision,
    generate_redistribution_proposals,
)


def _make_store(
    *,
    donor_cold_chain: bool = True,
    recipient_cold_chain: bool = True,
    cold_chain_required: bool = False,
    donor_stock: int = 100,
    donor_expiry: date = date(2026, 12, 22),
    recipient_stock: int = 5,
    transit_hours: float = 2.0,
) -> ScenarioStore:
    as_of = date(2026, 12, 7)
    fac_a = FacilityRecord(
        facility_id="FAC-REC",
        name="Clinic Alpha",
        facility_type="clinic",
        region="North",
        lat=1.0,
        lng=1.0,
        cold_chain=recipient_cold_chain,
        storage_capacity_units=1000,
    )
    fac_b = FacilityRecord(
        facility_id="FAC-DON",
        name="Hospital Beta",
        facility_type="hospital",
        region="Central",
        lat=1.2,
        lng=1.2,
        cold_chain=donor_cold_chain,
        storage_capacity_units=5000,
    )
    med = MedicineRecord(
        medicine_id="MED-TEST",
        name="Test Medicine",
        generic_name="Testinium",
        category="Essential",
        unit="units",
        cold_chain_required=cold_chain_required,
        lead_time_days=7,
        unit_cost_usd=1.0,
    )
    # 14 days of steady consumption: 2/day at FAC-REC, 2/day at FAC-DON
    consumption = {
        ("FAC-REC", "MED-TEST"): [
            ConsumptionRecord(
                date=date.fromordinal(as_of.toordinal() - i),
                facility_id="FAC-REC",
                medicine_id="MED-TEST",
                units_consumed=2,
            )
            for i in range(13, -1, -1)
        ],
        ("FAC-DON", "MED-TEST"): [
            ConsumptionRecord(
                date=date.fromordinal(as_of.toordinal() - i),
                facility_id="FAC-DON",
                medicine_id="MED-TEST",
                units_consumed=2,
            )
            for i in range(13, -1, -1)
        ],
    }
    batches = [
        BatchRecord(
            facility_id="FAC-REC",
            medicine_id="MED-TEST",
            batch_id="BAT-R1",
            quantity=recipient_stock,
            expiry_date=date(2027, 6, 1),
            received_date=date(2026, 11, 1),
        ),
        BatchRecord(
            facility_id="FAC-DON",
            medicine_id="MED-TEST",
            batch_id="BAT-D1",
            quantity=donor_stock,
            expiry_date=donor_expiry,
            received_date=date(2026, 6, 1),
        ),
    ]
    return ScenarioStore(
        scenario="challenge",
        as_of_date=as_of,
        facilities=[fac_a, fac_b],
        medicines={"MED-TEST": med},
        batches=batches,
        consumption=consumption,
        distances={
            ("FAC-DON", "FAC-REC"): (45.0, transit_hours),
            ("FAC-REC", "FAC-DON"): (45.0, transit_hours),
        },
    )


def test_cold_chain_mismatch_blocks_transfer() -> None:
    store = _make_store(
        cold_chain_required=True,
        donor_cold_chain=True,
        recipient_cold_chain=False,
    )
    proposals = generate_redistribution_proposals(store)
    assert proposals == []

    valid_store = _make_store(
        cold_chain_required=True,
        donor_cold_chain=True,
        recipient_cold_chain=True,
        donor_expiry=date(2027, 6, 1),
    )
    valid_proposals = generate_redistribution_proposals(valid_store)
    assert len(valid_proposals) == 1
    assert valid_proposals[0].cold_chain_required is True
    assert valid_proposals[0].cold_chain_verified is True


def test_donor_safety_stock_is_never_breached() -> None:
    # Daily use 2/day, safety_stock_days=21 -> safety floor = 42 units.
    # Long-dated batch of 50 -> surplus is at most 8 units.
    store = _make_store(donor_stock=50, donor_expiry=date(2027, 6, 1), recipient_stock=2)
    proposals = generate_redistribution_proposals(
        store,
        config=RedistributionConfig(
            target_cover_days=18.0,
            safety_stock_days=21.0,
            max_vehicle_capacity=120,
        ),
    )
    assert len(proposals) == 1
    assert proposals[0].quantity == 8
    safety_check = next(
        c for c in proposals[0].constraint_checks if c.id == "donor_safety_stock"
    )
    assert safety_check.passed is True

    # With donor_stock=42 (equal to safety floor), surplus is 0 -> no proposal.
    tight_store = _make_store(donor_stock=42, donor_expiry=date(2027, 6, 1))
    assert generate_redistribution_proposals(tight_store) == []


def test_vehicle_capacity_and_shelf_life_and_transit_constraints() -> None:
    # Transit time >= recipient days_to_stockout (2.5d) -> blocked.
    slow_store = _make_store(
        donor_stock=120,
        donor_expiry=date(2027, 6, 1),
        recipient_stock=5,
        transit_hours=72.0,
    )
    assert generate_redistribution_proposals(slow_store) == []

    # Remaining shelf life on arrival < 7 days -> blocked.
    stale_store = _make_store(
        donor_stock=120,
        donor_expiry=date(2026, 12, 12),
        recipient_stock=5,
        transit_hours=2.0,
    )
    assert generate_redistribution_proposals(stale_store) == []

    # Vehicle capacity=12 caps single-trip proposal at 12 and splits across trips.
    cap_store = _make_store(
        donor_stock=140,
        donor_expiry=date(2027, 6, 1),
        recipient_stock=2,
        transit_hours=2.0,
    )
    capped = generate_redistribution_proposals(
        cap_store,
        thresholds=RiskThresholds(),
        config=RedistributionConfig(max_vehicle_capacity=12),
    )
    assert len(capped) >= 1
    assert all(p.quantity <= 12 for p in capped)
    assert all(
        next(c for c in p.constraint_checks if c.id == "within_vehicle_capacity").passed
        for p in capped
    )


def test_apply_decision_updates_batches_and_audit_log() -> None:
    store = _make_store(donor_stock=120, donor_expiry=date(2027, 6, 1), recipient_stock=5)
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


def test_challenge_redistribution_api_and_decision_flow(client: TestClient) -> None:
    res = client.get("/api/redistribution?scenario=challenge")
    assert res.status_code == 200
    body = res.json()

    med_x_proposals = [
        p
        for p in body["proposals"]
        if p["from_facility"] == "FAC-B"
        and p["to_facility"] == "FAC-A"
        and p["medicine"] == "MED-X"
    ]
    assert len(med_x_proposals) == 1
    proposal = med_x_proposals[0]
    assert proposal["status"] == "pending"
    assert proposal["quantity"] > 0
    assert proposal["expiry_benefit"] > 0
    assert len(proposal["reasons"]) >= 3
    assert len(proposal["constraint_checks"]) == 5
    assert all(check["passed"] for check in proposal["constraint_checks"])

    # Before approval, check FAC-A MED-X stock via API
    inv_before = client.get(
        "/api/inventory?scenario=challenge&facility_id=FAC-A&medicine_id=MED-X"
    ).json()
    stock_before = inv_before["items"][0]["total_quantity"]
    assert stock_before == 5

    # Approve proposal (requires pharmacist role)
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
    decided_body = decide.json()
    assert decided_body["status"] == "approved"
    assert decided_body["inventory_updated"] is True
    assert decided_body["decided_by"] == "ops.lead"

    # Inventory at FAC-A must reflect transferred batch
    inv_after = client.get(
        "/api/inventory?scenario=challenge&facility_id=FAC-A&medicine_id=MED-X"
    ).json()
    assert inv_after["items"][0]["total_quantity"] == 5 + proposal["quantity"]

    # Audit log is present in GET /api/redistribution
    after_list = client.get("/api/redistribution?scenario=challenge").json()
    assert len(after_list["audit_log"]) == 1
    assert after_list["audit_log"][0]["proposal_id"] == proposal["id"]

    # Duplicate decision fails cleanly with 409
    dup = client.post(
        f"/api/redistribution/{proposal['id']}/decision?scenario=challenge",
        headers={"X-Role": "pharmacist"},
        json={"decision": "reject"},
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "PROPOSAL_ALREADY_DECIDED"

    # Unknown proposal ID fails cleanly with 404
    missing = client.post(
        "/api/redistribution/REDIST-999/decision?scenario=challenge",
        headers={"X-Role": "pharmacist"},
        json={"decision": "approve"},
    )
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "RESOURCE_NOT_FOUND"


def test_extended_redistribution_respects_cold_chain_constraint(
    client: TestClient,
) -> None:
    res = client.get("/api/redistribution?scenario=extended")
    assert res.status_code == 200
    proposals = res.json()["proposals"]
    for p in proposals:
        assert all(c["passed"] for c in p["constraint_checks"])
        if p["cold_chain_required"]:
            assert p["cold_chain_verified"] is True


def test_each_constraint_violation_blocks_individually() -> None:
    baseline = _make_store(
        donor_cold_chain=True,
        recipient_cold_chain=True,
        cold_chain_required=True,
        donor_stock=120,
        donor_expiry=date(2027, 6, 1),
        recipient_stock=4,
        transit_hours=2.0,
    )
    assert len(generate_redistribution_proposals(baseline)) == 1

    # 1. Violate donor safety stock only (daily 2 * 21 = 42 safety stock -> stock 42 has 0 surplus)
    no_safety = _make_store(
        donor_cold_chain=True,
        recipient_cold_chain=True,
        cold_chain_required=True,
        donor_stock=42,
        donor_expiry=date(2027, 6, 1),
        recipient_stock=4,
        transit_hours=2.0,
    )
    assert generate_redistribution_proposals(no_safety) == []

    # 2. Violate cold-chain donor capability only
    donor_no_cold = _make_store(
        donor_cold_chain=False,
        recipient_cold_chain=True,
        cold_chain_required=True,
        donor_stock=120,
        donor_expiry=date(2027, 6, 1),
        recipient_stock=4,
        transit_hours=2.0,
    )
    assert generate_redistribution_proposals(donor_no_cold) == []

    # 3. Violate transit time >= recipient days_to_stockout (4 / 2.0 = 2.0d -> 48h == 2.0d)
    slow_transit = _make_store(
        donor_cold_chain=True,
        recipient_cold_chain=True,
        cold_chain_required=True,
        donor_stock=120,
        donor_expiry=date(2027, 6, 1),
        recipient_stock=4,
        transit_hours=48.0,
    )
    assert generate_redistribution_proposals(slow_transit) == []

    # 4. Violate minimum remaining shelf life on arrival (< 7 days)
    short_shelf_life = _make_store(
        donor_cold_chain=True,
        recipient_cold_chain=True,
        cold_chain_required=True,
        donor_stock=120,
        donor_expiry=date(2026, 12, 13),
        recipient_stock=4,
        transit_hours=2.0,
    )
    assert generate_redistribution_proposals(short_shelf_life) == []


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
    body = rej.json()
    assert body["status"] == "rejected"
    assert body["inventory_updated"] is False

    inv_after = client.get(
        f"/api/inventory?scenario=challenge&facility_id={prop['to_facility']}&medicine_id={prop['medicine']}"
    ).json()["items"][0]["total_quantity"]
    assert inv_after == inv_before

    audit = client.get("/api/redistribution?scenario=challenge").json()["audit_log"]
    assert len(audit) == 1
    assert audit[0]["decision"] == "reject"
    assert audit[0]["decided_by"] == "chief.pharm"


def test_expired_donor_batch_does_not_inflate_donor_safety_stock() -> None:
    as_of = date(2026, 12, 7)
    fac_rec = FacilityRecord("FAC-REC", "Clinic Alpha", "clinic", "North", 1.0, 1.0, True, 1000)
    fac_don = FacilityRecord("FAC-DON", "Hospital Beta", "hospital", "Central", 1.2, 1.2, True, 5000)
    med = MedicineRecord("MED-TEST", "Test Medicine", "Testinium", "Essential", "units", False, 7, 1.0)
    cons_rec = [ConsumptionRecord(date.fromordinal(as_of.toordinal() - i), "FAC-REC", "MED-TEST", 2) for i in range(13, -1, -1)]
    cons_don = [ConsumptionRecord(date.fromordinal(as_of.toordinal() - i), "FAC-DON", "MED-TEST", 2) for i in range(13, -1, -1)]

    # Donor holds 50 ALREADY-EXPIRED units + 45 fresh units.
    # Safety stock = ceil(21 * 2) = 42 usable units -> at most 3 fresh units may transfer!
    store = ScenarioStore(
        scenario="challenge",
        as_of_date=as_of,
        facilities=[fac_rec, fac_don],
        medicines={"MED-TEST": med},
        batches=[
            BatchRecord("FAC-DON", "MED-TEST", "BAT-EXPIRED", 50, date(2026, 12, 5), date(2026, 6, 1)),
            BatchRecord("FAC-DON", "MED-TEST", "BAT-FRESH", 45, date(2027, 6, 1), date(2026, 11, 1)),
            BatchRecord("FAC-REC", "MED-TEST", "BAT-REC", 4, date(2027, 6, 1), date(2026, 11, 1)),
        ],
        consumption={("FAC-REC", "MED-TEST"): cons_rec, ("FAC-DON", "MED-TEST"): cons_don},
        distances={("FAC-DON", "FAC-REC"): (45.0, 2.0), ("FAC-REC", "FAC-DON"): (45.0, 2.0)},
    )
    proposals = generate_redistribution_proposals(store)
    assert len(proposals) == 1
    assert proposals[0].batch_id == "BAT-FRESH"
    assert proposals[0].quantity == 3
    usable_remaining = 45 - sum(p.quantity for p in proposals)
    assert usable_remaining >= 42


def test_haversine_distance_fallback_and_competing_recipients() -> None:
    as_of = date(2026, 12, 7)
    fac_don = FacilityRecord("FAC-DON", "Hub", "hospital", "Central", 12.9, 77.5, True, 5000)
    fac_u1 = FacilityRecord("FAC-U1", "Clinic Urgent", "clinic", "North", 13.0, 77.6, True, 800)
    fac_u2 = FacilityRecord("FAC-U2", "Clinic Soon", "clinic", "South", 13.1, 77.7, True, 800)
    med = MedicineRecord("MED-COMP", "Competing Med", "Comp", "Essential", "units", False, 7, 1.0)
    cons_don = [ConsumptionRecord(date.fromordinal(as_of.toordinal() - i), "FAC-DON", "MED-COMP", 2) for i in range(13, -1, -1)]
    # FAC-U1: 2/day, stock 4 -> 2.0d cover, need = 18*2 - 4 = 32
    # FAC-U2: 5/day, stock 25 -> 5.0d cover, need = 18*5 - 25 = 65
    cons_u1 = [ConsumptionRecord(date.fromordinal(as_of.toordinal() - i), "FAC-U1", "MED-COMP", 2) for i in range(13, -1, -1)]
    cons_u2 = [ConsumptionRecord(date.fromordinal(as_of.toordinal() - i), "FAC-U2", "MED-COMP", 5) for i in range(13, -1, -1)]

    # Donor usable stock=120, safety=42 -> max total outgoing=78 (32 to FAC-U1, 46 remaining to FAC-U2).
    # No explicit distances passed -> haversine coordinate fallback is exercised.
    store = ScenarioStore(
        scenario="challenge",
        as_of_date=as_of,
        facilities=[fac_don, fac_u1, fac_u2],
        medicines={"MED-COMP": med},
        batches=[
            BatchRecord("FAC-DON", "MED-COMP", "BAT-HUB", 120, date(2027, 6, 1), date(2026, 10, 1)),
            BatchRecord("FAC-U1", "MED-COMP", "BAT-U1", 4, date(2027, 6, 1), date(2026, 10, 1)),
            BatchRecord("FAC-U2", "MED-COMP", "BAT-U2", 25, date(2027, 6, 1), date(2026, 10, 1)),
        ],
        consumption={
            ("FAC-DON", "MED-COMP"): cons_don,
            ("FAC-U1", "MED-COMP"): cons_u1,
            ("FAC-U2", "MED-COMP"): cons_u2,
        },
        distances={},
    )
    proposals = generate_redistribution_proposals(store)
    assert len(proposals) == 2
    assert proposals[0].to_facility == "FAC-U1"
    assert proposals[0].quantity == 32
    assert proposals[1].to_facility == "FAC-U2"
    assert proposals[1].quantity == 46
    assert proposals[0].distance_km > 0
    assert proposals[0].transit_hours > 0
    assert sum(p.quantity for p in proposals) == 78
    assert 120 - sum(p.quantity for p in proposals) == 42


