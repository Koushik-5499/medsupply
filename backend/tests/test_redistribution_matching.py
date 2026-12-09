from datetime import date

from fastapi.testclient import TestClient

from app.data.records import (
    BatchRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
)
from app.services.redistribution import generate_redistribution_proposals
from tests.redistribution_test_helpers import make_daily_history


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


def test_expired_donor_batch_does_not_inflate_donor_safety_stock() -> None:
    as_of = date(2026, 12, 7)
    fac_rec = FacilityRecord("FAC-REC", "Clinic Alpha", "clinic", "North", 1.0, 1.0, True, 1000)
    fac_don = FacilityRecord("FAC-DON", "Hospital Beta", "hospital", "Central", 1.2, 1.2, True, 5000)
    med = MedicineRecord("MED-TEST", "Test Medicine", "Testinium", "Essential", "units", False, 7, 1.0)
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
        consumption={
            ("FAC-REC", "MED-TEST"): make_daily_history("FAC-REC", "MED-TEST", 2, as_of),
            ("FAC-DON", "MED-TEST"): make_daily_history("FAC-DON", "MED-TEST", 2, as_of),
        },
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
            ("FAC-DON", "MED-COMP"): make_daily_history("FAC-DON", "MED-COMP", 2, as_of),
            ("FAC-U1", "MED-COMP"): make_daily_history("FAC-U1", "MED-COMP", 2, as_of),
            ("FAC-U2", "MED-COMP"): make_daily_history("FAC-U2", "MED-COMP", 5, as_of),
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

