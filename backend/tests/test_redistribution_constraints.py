from datetime import date

import pytest

from app.services.forecasting import RiskThresholds
from app.services.redistribution import (
    RedistributionConfig,
    generate_redistribution_proposals,
)
from tests.redistribution_test_helpers import RedistStoreConfig, make_redist_store


def test_cold_chain_mismatch_blocks_transfer() -> None:
    store = make_redist_store(
        RedistStoreConfig(
            cold_chain_required=True,
            donor_cold_chain=True,
            recipient_cold_chain=False,
        )
    )
    assert generate_redistribution_proposals(store) == []

    valid_store = make_redist_store(
        RedistStoreConfig(
            cold_chain_required=True,
            donor_cold_chain=True,
            recipient_cold_chain=True,
            donor_expiry=date(2027, 6, 1),
        )
    )
    valid_proposals = generate_redistribution_proposals(valid_store)
    assert len(valid_proposals) == 1
    assert valid_proposals[0].cold_chain_required is True
    assert valid_proposals[0].cold_chain_verified is True


def test_donor_safety_stock_is_never_breached() -> None:
    store = make_redist_store(
        RedistStoreConfig(donor_stock=50, donor_expiry=date(2027, 6, 1), recipient_stock=2)
    )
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

    tight_store = make_redist_store(
        RedistStoreConfig(donor_stock=42, donor_expiry=date(2027, 6, 1))
    )
    assert generate_redistribution_proposals(tight_store) == []


def test_vehicle_capacity_and_shelf_life_and_transit_constraints() -> None:
    slow_store = make_redist_store(
        RedistStoreConfig(
            donor_stock=120,
            donor_expiry=date(2027, 6, 1),
            recipient_stock=5,
            transit_hours=72.0,
        )
    )
    assert generate_redistribution_proposals(slow_store) == []

    stale_store = make_redist_store(
        RedistStoreConfig(
            donor_stock=120,
            donor_expiry=date(2026, 12, 12),
            recipient_stock=5,
            transit_hours=2.0,
        )
    )
    assert generate_redistribution_proposals(stale_store) == []

    cap_store = make_redist_store(
        RedistStoreConfig(
            donor_stock=140,
            donor_expiry=date(2027, 6, 1),
            recipient_stock=2,
            transit_hours=2.0,
        )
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


@pytest.mark.parametrize(
    "bad_cfg",
    [
        RedistStoreConfig(
            cold_chain_required=True,
            donor_stock=42,
            donor_expiry=date(2027, 6, 1),
            recipient_stock=4,
        ),
        RedistStoreConfig(
            donor_cold_chain=False,
            cold_chain_required=True,
            donor_stock=120,
            donor_expiry=date(2027, 6, 1),
            recipient_stock=4,
        ),
        RedistStoreConfig(
            cold_chain_required=True,
            donor_stock=120,
            donor_expiry=date(2027, 6, 1),
            recipient_stock=4,
            transit_hours=48.0,
        ),
        RedistStoreConfig(
            cold_chain_required=True,
            donor_stock=120,
            donor_expiry=date(2026, 12, 13),
            recipient_stock=4,
            transit_hours=2.0,
        ),
    ],
)
def test_each_constraint_violation_blocks_individually(
    bad_cfg: RedistStoreConfig,
) -> None:
    baseline = make_redist_store(
        RedistStoreConfig(
            cold_chain_required=True,
            donor_stock=120,
            donor_expiry=date(2027, 6, 1),
            recipient_stock=4,
        )
    )
    assert len(generate_redistribution_proposals(baseline)) == 1
    assert generate_redistribution_proposals(make_redist_store(bad_cfg)) == []

