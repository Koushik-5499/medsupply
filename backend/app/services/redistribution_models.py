"""Shared data models and configuration for redistribution matching."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from app.data.records import BatchRecord, FacilityRecord, MedicineRecord
from app.models.analytics import ForecastItem


@dataclass(frozen=True, slots=True)
class RedistributionConfig:
    """Configurable thresholds and operational limits for redistribution planning."""

    target_cover_days: float = 18.0
    safety_stock_days: float = 21.0
    max_vehicle_capacity: int = 120
    min_shelf_life_on_arrival_days: int = 7
    expiry_horizon_days: int = 30
    distance_cost_weight: float = 0.05
    expiry_benefit_weight: float = 3.0


@dataclass(frozen=True, slots=True)
class CandidateTransfer:
    """Scored feasible donor-to-recipient transfer candidate before commitment."""

    score: float
    donor_facility: FacilityRecord
    recipient_facility: FacilityRecord
    batch: BatchRecord
    quantity: int
    distance_km: float
    transit_hours: float
    expiry_benefit: int
    donor_safety_stock: int
    donor_remaining_after: int
    donor_days_remaining_after: float | None
    recipient_days_to_stockout: float
    recipient_need: int
    remaining_shelf_life_days: float


@dataclass(slots=True)
class MatchingWorkspace:
    """Mutable working state tracking batch allocations and surplus across rounds."""

    as_of_date: date
    fac_map: dict[str, FacilityRecord]
    facilities_list: list[FacilityRecord]
    medicines_map: dict[str, MedicineRecord]
    distances: dict[tuple[str, str], tuple[float, float]]
    fc_by_pair: dict[tuple[str, str], ForecastItem]
    batches_by_pair: dict[tuple[str, str], list[BatchRecord]] = field(
        default_factory=dict
    )
    pair_stock: dict[tuple[str, str], int] = field(default_factory=dict)
    batch_remaining: dict[tuple[str, str, str], int] = field(default_factory=dict)
    donor_safety: dict[tuple[str, str], int] = field(default_factory=dict)
    donor_surplus: dict[tuple[str, str], int] = field(default_factory=dict)
    expiring_units_by_batch: dict[tuple[str, str, str], int] = field(
        default_factory=dict
    )


@dataclass(frozen=True, slots=True)
class CandidateEvalInput:
    """Inputs needed to validate and score one donor batch transfer candidate."""

    ws: MatchingWorkspace
    donor_fac: FacilityRecord
    rec_fac: FacilityRecord
    med: MedicineRecord
    batch: BatchRecord
    rec_days_to_stockout: float
    rec_remaining_need: int
    config: RedistributionConfig


def is_cold_chain_compatible(
    med: MedicineRecord, donor: FacilityRecord, recipient: FacilityRecord
) -> bool:
    """Return True when ambient transport suffices or both facilities support cold chain."""
    if not med.cold_chain_required:
        return True
    return donor.cold_chain and recipient.cold_chain
