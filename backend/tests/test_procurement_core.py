from datetime import date

from app.data.records import (
    BatchRecord,
    ConsumptionRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
)
from app.models.analytics import RedistributionProposal
from app.services.procurement import (
    ProcurementConfig,
    ProcurementQuery,
    build_procurement_recommendations,
)


def _make_daily_usage(daily_use: int, as_of: date) -> list[ConsumptionRecord]:
    return [
        ConsumptionRecord(
            date=date.fromordinal(as_of.toordinal() - i),
            facility_id="FAC-1",
            medicine_id="MED-1",
            units_consumed=daily_use,
        )
        for i in range(13, -1, -1)
    ]


def make_procurement_store(
    *,
    stock: int,
    daily_use: int = 2,
    lead_time_days: int = 7,
    proposals: list[RedistributionProposal] | None = None,
) -> ScenarioStore:
    as_of = date(2026, 12, 7)
    fac = FacilityRecord(
        facility_id="FAC-1",
        name="Central Clinic",
        facility_type="clinic",
        region="North",
        lat=1.0,
        lng=1.0,
        cold_chain=True,
        storage_capacity_units=1000,
    )
    med = MedicineRecord(
        medicine_id="MED-1",
        name="Essential Antibiotic",
        generic_name="Amoxicillin",
        category="Antibiotic",
        unit="tablets",
        cold_chain_required=False,
        lead_time_days=lead_time_days,
        unit_cost_usd=0.5,
    )
    batch = BatchRecord("FAC-1", "MED-1", "BAT-1", stock, date(2027, 8, 1), date(2026, 11, 1))
    return ScenarioStore(
        scenario="challenge",
        as_of_date=as_of,
        facilities=[fac],
        medicines={"MED-1": med},
        batches=[batch],
        consumption={("FAC-1", "MED-1"): _make_daily_usage(daily_use, as_of)},
        distances={("FAC-1", "FAC-1"): (0.0, 0.0)},
        proposals=proposals if proposals is not None else [],
    )


def make_proposal_fixture(
    *,
    proposal_id: str,
    quantity: int,
    status: str,
    decided_at: str | None = None,
) -> RedistributionProposal:
    return RedistributionProposal(
        id=proposal_id,
        from_facility="FAC-DON",
        from_facility_name="Regional Hub",
        to_facility="FAC-1",
        to_facility_name="Central Clinic",
        medicine="MED-1",
        medicine_name="Essential Antibiotic",
        batch_id="BAT-D1",
        quantity=quantity,
        distance_km=20.0,
        transit_hours=1.0,
        expiry_benefit=0,
        expiry_benefit_summary="Rebalance",
        cold_chain_required=False,
        cold_chain_verified=True,
        status=status,  # type: ignore[arg-type]
        priority_score=80.0,
        reasons=["Shortage transfer"],
        created_at="2026-12-07T08:00:00Z",
        decided_at=decided_at,
    )


def test_reorder_point_pack_rounding_and_urgent_flag() -> None:
    store = make_procurement_store(stock=10, daily_use=2, lead_time_days=7)
    resp = build_procurement_recommendations(
        store,
        ProcurementQuery(
            config=ProcurementConfig(
                safety_stock_days=10, review_period_days=14, pack_size=10
            )
        ),
    )
    assert len(resp.recommendations) == 1
    rec = resp.recommendations[0]
    assert rec.reorder_point == 34
    assert rec.recommended_quantity == 40
    assert rec.urgent is True
    assert rec.urgency == "immediate"
    assert rec.order_by_date == "2026-12-07"


def test_non_urgent_order_has_future_order_by_date() -> None:
    store = make_procurement_store(stock=20, daily_use=2, lead_time_days=7)
    resp = build_procurement_recommendations(
        store,
        ProcurementQuery(
            config=ProcurementConfig(
                safety_stock_days=10, review_period_days=14, pack_size=10
            )
        ),
    )
    assert len(resp.recommendations) == 1
    rec = resp.recommendations[0]
    assert rec.urgent is False
    assert rec.urgency == "soon"
    assert rec.order_by_date == "2026-12-10"
    assert rec.recommended_quantity == 30


def test_skips_procurement_when_pending_transfer_covers_shortage() -> None:
    pending_transfer = make_proposal_fixture(
        proposal_id="REDIST-001", quantity=25, status="pending"
    )
    store = make_procurement_store(
        stock=10, daily_use=2, lead_time_days=7, proposals=[pending_transfer]
    )
    resp = build_procurement_recommendations(
        store,
        ProcurementQuery(
            config=ProcurementConfig(
                safety_stock_days=10, review_period_days=14, pack_size=10
            )
        ),
    )
    assert resp.recommendations == []
    assert resp.summary.skipped_due_to_transfers == 1
    assert len(resp.skipped_recommendations) == 1
    skipped = resp.skipped_recommendations[0]
    assert skipped.incoming_transfer_units == 25
    assert "25 units" in skipped.reason
    assert "Regional Hub" in skipped.reason


def test_approved_transfer_does_not_double_count_incoming_units() -> None:
    approved_transfer = make_proposal_fixture(
        proposal_id="REDIST-001",
        quantity=25,
        status="approved",
        decided_at="2026-12-07T09:00:00Z",
    )
    store = make_procurement_store(
        stock=15, daily_use=2, lead_time_days=7, proposals=[approved_transfer]
    )
    resp = build_procurement_recommendations(
        store,
        ProcurementQuery(
            config=ProcurementConfig(
                safety_stock_days=10, review_period_days=14, pack_size=10
            )
        ),
    )
    assert len(resp.recommendations) == 1
    assert resp.recommendations[0].effective_stock_after_transfers == 15
    assert resp.recommendations[0].recommended_quantity == 30
