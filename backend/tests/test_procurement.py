from datetime import date

from fastapi.testclient import TestClient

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


def _make_procurement_store(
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
    history = [
        ConsumptionRecord(
            date=date.fromordinal(as_of.toordinal() - i),
            facility_id="FAC-1",
            medicine_id="MED-1",
            units_consumed=daily_use,
        )
        for i in range(13, -1, -1)
    ]
    return ScenarioStore(
        scenario="challenge",
        as_of_date=as_of,
        facilities=[fac],
        medicines={"MED-1": med},
        batches=[
            BatchRecord(
                facility_id="FAC-1",
                medicine_id="MED-1",
                batch_id="BAT-1",
                quantity=stock,
                expiry_date=date(2027, 8, 1),
                received_date=date(2026, 11, 1),
            )
        ],
        consumption={("FAC-1", "MED-1"): history},
        distances={("FAC-1", "FAC-1"): (0.0, 0.0)},
        proposals=proposals if proposals is not None else [],
    )


def test_reorder_point_pack_rounding_and_urgent_flag() -> None:
    # daily_use=2, lead_time=7, safety_stock_days=10 -> safety=20, reorder_point=34
    # review_period=14 -> target=2*(7+14)=42
    # stock=10 (5d cover <= 7d lead time) -> urgent=True, raw=32 -> pack(10) rounds to 40
    store = _make_procurement_store(stock=10, daily_use=2, lead_time_days=7)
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
    # daily_use=2, lead_time=7, reorder_point=34
    # stock=20 (10d cover > 7d lead time, below 34 ROP) -> slack=3d -> order_by=2026-12-10
    store = _make_procurement_store(stock=20, daily_use=2, lead_time_days=7)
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
    # stock=10 < reorder_point 34, but pending transfer adds 25 -> effective_stock=35 >= 34
    pending_transfer = RedistributionProposal(
        id="REDIST-001",
        from_facility="FAC-DON",
        from_facility_name="Regional Hub",
        to_facility="FAC-1",
        to_facility_name="Central Clinic",
        medicine="MED-1",
        medicine_name="Essential Antibiotic",
        batch_id="BAT-D1",
        quantity=25,
        distance_km=20.0,
        transit_hours=1.0,
        expiry_benefit=0,
        expiry_benefit_summary="Rebalance",
        cold_chain_required=False,
        cold_chain_verified=True,
        status="pending",
        priority_score=80.0,
        reasons=["Shortage transfer"],
        created_at="2026-12-07T08:00:00Z",
    )
    store = _make_procurement_store(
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
    # Once approved, store.batches already holds the transferred units (e.g., 10+25=35).
    approved_transfer = RedistributionProposal(
        id="REDIST-001",
        from_facility="FAC-DON",
        from_facility_name="Regional Hub",
        to_facility="FAC-1",
        to_facility_name="Central Clinic",
        medicine="MED-1",
        medicine_name="Essential Antibiotic",
        batch_id="BAT-D1",
        quantity=25,
        distance_km=20.0,
        transit_hours=1.0,
        expiry_benefit=0,
        expiry_benefit_summary="Rebalance",
        cold_chain_required=False,
        cold_chain_verified=True,
        status="approved",
        priority_score=80.0,
        reasons=["Shortage transfer"],
        created_at="2026-12-07T08:00:00Z",
        decided_at="2026-12-07T09:00:00Z",
    )
    # Current stock=15 in store.batches (insufficient vs ROP 34) — an approved
    # transfer must not be counted again as pending incoming stock.
    store = _make_procurement_store(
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


def test_challenge_and_extended_procurement_api(client: TestClient) -> None:
    res = client.get("/api/procurement?scenario=challenge")
    assert res.status_code == 200
    body = res.json()

    # FAC-A / MED-X shortage is covered by pending transfer from FAC-B -> skipped
    assert body["summary"]["skipped_due_to_transfers"] >= 1
    skipped_pairs = {
        (item["facility_id"], item["medicine_id"])
        for item in body["skipped_recommendations"]
    }
    assert ("FAC-A", "MED-X") in skipped_pairs

    for rec in body["recommendations"]:
        assert rec["recommended_quantity"] >= 10
        assert rec["recommended_quantity"] % 10 == 0
        assert rec["notes"]

    ext_res = client.get("/api/procurement?scenario=extended")
    assert ext_res.status_code == 200
    ext_body = ext_res.json()
    assert ext_body["summary"]["total_recommendations"] > 0
    immediate_only = client.get(
        "/api/procurement?scenario=extended&urgency=immediate"
    )
    assert immediate_only.status_code == 200
    assert all(
        r["urgency"] == "immediate" and r["urgent"] is True
        for r in immediate_only.json()["recommendations"]
    )


def test_procurement_never_negative_and_custom_pack_size_and_zero_demand() -> None:
    # Over-stocked or incoming transfers exceeding target cover never produce negative order quantities
    over_incoming = RedistributionProposal(
        id="REDIST-901",
        from_facility="FAC-DON",
        from_facility_name="Donor Hub",
        to_facility="FAC-1",
        to_facility_name="Central Clinic",
        medicine="MED-1",
        medicine_name="Essential Antibiotic",
        batch_id="BAT-D9",
        quantity=120,
        distance_km=10.0,
        transit_hours=0.5,
        expiry_benefit=0,
        expiry_benefit_summary="Rebalance",
        cold_chain_required=False,
        cold_chain_verified=True,
        status="pending",
        priority_score=70.0,
        reasons=["Surplus transfer"],
        created_at="2026-12-07T08:00:00Z",
    )
    surplus_store = _make_procurement_store(
        stock=200, daily_use=2, lead_time_days=7, proposals=[over_incoming]
    )
    surplus_resp = build_procurement_recommendations(surplus_store)
    assert surplus_resp.recommendations == []
    assert surplus_resp.summary.total_recommended_units == 0

    # Custom pack_size=25 rounds raw deficit cleanly without ever emitting negatives
    pack_store = _make_procurement_store(stock=12, daily_use=2, lead_time_days=5)
    pack_resp = build_procurement_recommendations(
        pack_store,
        ProcurementQuery(
            config=ProcurementConfig(
                safety_stock_days=10, review_period_days=14, pack_size=25
            )
        ),
    )
    # target = 2*(5+14) = 38, raw = 38 - 12 = 26 -> rounded up to pack_size 25 = 50
    assert len(pack_resp.recommendations) == 1
    assert pack_resp.recommendations[0].recommended_quantity == 50

    # Zero daily use yields no spurious order
    zero_use_store = _make_procurement_store(stock=0, daily_use=0, lead_time_days=7)
    assert build_procurement_recommendations(zero_use_store).recommendations == []
