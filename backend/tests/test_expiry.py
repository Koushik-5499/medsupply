from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.data.records import BatchRecord
from app.services.expiry import (
    ExpiryActionContext,
    FefoSimulationInput,
    simulate_fefo_expiry_for_pair,
    suggest_expiry_action,
)


def test_fefo_simulation_consumes_earliest_batch_first() -> None:
    as_of = date(2026, 12, 7)
    batches = [
        # Passed unsorted intentionally to verify FEFO sorting
        BatchRecord(
            facility_id="FAC-1",
            medicine_id="MED-1",
            batch_id="B-LATER",
            quantity=25,
            expiry_date=as_of + timedelta(days=20),
            received_date=as_of - timedelta(days=30),
        ),
        BatchRecord(
            facility_id="FAC-1",
            medicine_id="MED-1",
            batch_id="B-SOON",
            quantity=30,
            expiry_date=as_of + timedelta(days=10),
            received_date=as_of - timedelta(days=60),
        ),
    ]

    # At 2.0 units/day:
    # - In 10 days: 20 demand consumed by B-SOON -> 10 units expire in B-SOON!
    # - In 20 days: total 40 demand, minus 20 already allocated to B-SOON = 20 available for B-LATER -> 5 units expire in B-LATER!
    flagged = simulate_fefo_expiry_for_pair(
        FefoSimulationInput(
            facility_id="FAC-1",
            facility_name="Clinic 1",
            medicine_id="MED-1",
            medicine_name="Med 1",
            batches=batches,
            avg_daily_consumption=2.0,
            as_of_date=as_of,
            unit_cost_usd=1.5,
            horizon_days=30,
        )
    )

    assert [b.batch_id for b in flagged] == ["B-SOON", "B-LATER"]
    assert flagged[0].projected_usage_before_expiry == 20
    assert flagged[0].units_likely_to_expire == 10
    assert flagged[1].projected_usage_before_expiry == 20
    assert flagged[1].units_likely_to_expire == 5


def test_expired_batch_does_not_steal_demand_from_fresh_batches() -> None:
    as_of = date(2026, 12, 7)
    batches = [
        BatchRecord(
            facility_id="FAC-1",
            medicine_id="MED-1",
            batch_id="B-EXPIRED",
            quantity=10,
            expiry_date=as_of - timedelta(days=2),
            received_date=as_of - timedelta(days=180),
        ),
        BatchRecord(
            facility_id="FAC-1",
            medicine_id="MED-1",
            batch_id="B-VALID",
            quantity=12,
            expiry_date=as_of + timedelta(days=10),
            received_date=as_of - timedelta(days=30),
        ),
    ]

    flagged = simulate_fefo_expiry_for_pair(
        FefoSimulationInput(
            facility_id="FAC-1",
            facility_name="Clinic 1",
            medicine_id="MED-1",
            medicine_name="Med 1",
            batches=batches,
            avg_daily_consumption=2.0,
            as_of_date=as_of,
            unit_cost_usd=1.0,
            horizon_days=30,
        )
    )

    assert flagged[0].batch_id == "B-EXPIRED"
    assert flagged[0].units_likely_to_expire == 10
    assert flagged[1].batch_id == "B-VALID"
    assert flagged[1].units_likely_to_expire == 0


def test_suggest_expiry_action_covers_all_action_types() -> None:
    exp = date(2026, 12, 22)

    transfer = suggest_expiry_action(
        ExpiryActionContext(
            quantity=45,
            units_likely_to_expire=15,
            days_to_expiry=15,
            expiry_date=exp,
            avg_daily_consumption=2.0,
            shortage_recipient=("Facility A", 4.0),
        )
    )
    assert "Transfer" in transfer

    prioritise = suggest_expiry_action(
        ExpiryActionContext(
            quantity=20,
            units_likely_to_expire=0,
            days_to_expiry=10,
            expiry_date=exp,
            avg_daily_consumption=2.0,
        )
    )
    assert "Prioritise use" in prioritise

    discount = suggest_expiry_action(
        ExpiryActionContext(
            quantity=30,
            units_likely_to_expire=12,
            days_to_expiry=12,
            expiry_date=exp,
            avg_daily_consumption=1.5,
        )
    )
    assert "Discount" in discount

    ret = suggest_expiry_action(
        ExpiryActionContext(
            quantity=50,
            units_likely_to_expire=10,
            days_to_expiry=20,
            expiry_date=exp,
            avg_daily_consumption=2.0,
        )
    )
    assert "Return" in ret


def test_api_expiry_challenge_flags_facility_b_medicine_x(client: TestClient) -> None:
    res = client.get("/api/expiry?scenario=challenge")
    assert res.status_code == 200
    data = res.json()

    assert data["summary"]["at_risk_batches"] == 3
    assert data["summary"]["total_units_likely_to_expire"] >= 30

    fac_b_x = next(
        b
        for b in data["batches"]
        if b["facility_id"] == "FAC-B" and b["medicine_id"] == "MED-X"
    )
    assert fac_b_x["batch_id"] == "BAT-BX-01"
    assert fac_b_x["days_to_expiry"] == 15
    assert fac_b_x["units_likely_to_expire"] >= 14
    assert "Transfer" in fac_b_x["suggested_action"]
    assert "Facility A" in fac_b_x["suggested_action"]


def test_api_expiry_extended_cold_chain_matches_cold_chain_recipient(
    client: TestClient,
) -> None:
    res = client.get("/api/expiry?scenario=extended&medicine_id=MED-06")
    assert res.status_code == 200
    batches = res.json()["batches"]
    assert len(batches) == 1
    assert batches[0]["facility_id"] == "FAC-01"
    assert batches[0]["units_likely_to_expire"] > 0
    assert "West River" in batches[0]["suggested_action"]


def test_fefo_edge_dates_boundary_today_and_zero_qty() -> None:
    as_of = date(2026, 12, 7)
    batches = [
        BatchRecord(
            facility_id="FAC-1",
            medicine_id="MED-1",
            batch_id="B-EMPTY",
            quantity=0,
            expiry_date=as_of + timedelta(days=5),
            received_date=as_of - timedelta(days=20),
        ),
        BatchRecord(
            facility_id="FAC-1",
            medicine_id="MED-1",
            batch_id="B-TODAY",
            quantity=8,
            expiry_date=as_of,
            received_date=as_of - timedelta(days=90),
        ),
        BatchRecord(
            facility_id="FAC-1",
            medicine_id="MED-1",
            batch_id="B-BOUNDARY-30",
            quantity=80,
            expiry_date=as_of + timedelta(days=30),
            received_date=as_of - timedelta(days=60),
        ),
        BatchRecord(
            facility_id="FAC-1",
            medicine_id="MED-1",
            batch_id="B-OUTSIDE-31",
            quantity=80,
            expiry_date=as_of + timedelta(days=31),
            received_date=as_of - timedelta(days=10),
        ),
    ]

    flagged = simulate_fefo_expiry_for_pair(
        FefoSimulationInput(
            facility_id="FAC-1",
            facility_name="Clinic 1",
            medicine_id="MED-1",
            medicine_name="Med 1",
            batches=batches,
            avg_daily_consumption=2.0,
            as_of_date=as_of,
            unit_cost_usd=1.0,
            horizon_days=30,
        )
    )
    flagged_ids = [b.batch_id for b in flagged]
    assert flagged_ids == ["B-TODAY", "B-BOUNDARY-30"]
    assert flagged[0].days_to_expiry == 0
    assert flagged[0].units_likely_to_expire == 8
    assert flagged[1].days_to_expiry == 30
    # 30 days * 2.0/day = 60 consumed -> 80 - 60 = 20 expiring
    assert flagged[1].units_likely_to_expire == 20

