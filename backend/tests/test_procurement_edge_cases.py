from fastapi.testclient import TestClient

from app.services.procurement import (
    ProcurementConfig,
    ProcurementQuery,
    build_procurement_recommendations,
)
from tests.test_procurement_core import make_procurement_store, make_proposal_fixture


def test_challenge_and_extended_procurement_api(client: TestClient) -> None:
    res = client.get("/api/procurement?scenario=challenge")
    assert res.status_code == 200
    body = res.json()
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
    assert ext_res.json()["summary"]["total_recommendations"] > 0

    immediate_only = client.get(
        "/api/procurement?scenario=extended&urgency=immediate"
    )
    assert immediate_only.status_code == 200
    assert all(
        r["urgency"] == "immediate" and r["urgent"] is True
        for r in immediate_only.json()["recommendations"]
    )


def test_procurement_never_negative_and_custom_pack_size_and_zero_demand() -> None:
    over_incoming = make_proposal_fixture(
        proposal_id="REDIST-901", quantity=120, status="pending"
    )
    surplus_store = make_procurement_store(
        stock=200, daily_use=2, lead_time_days=7, proposals=[over_incoming]
    )
    surplus_resp = build_procurement_recommendations(surplus_store)
    assert surplus_resp.recommendations == []
    assert surplus_resp.summary.total_recommended_units == 0

    pack_store = make_procurement_store(stock=12, daily_use=2, lead_time_days=5)
    pack_resp = build_procurement_recommendations(
        pack_store,
        ProcurementQuery(
            config=ProcurementConfig(
                safety_stock_days=10, review_period_days=14, pack_size=25
            )
        ),
    )
    assert len(pack_resp.recommendations) == 1
    assert pack_resp.recommendations[0].recommended_quantity == 50

    zero_use_store = make_procurement_store(stock=0, daily_use=0, lead_time_days=7)
    assert build_procurement_recommendations(zero_use_store).recommendations == []

