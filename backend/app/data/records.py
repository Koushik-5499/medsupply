"""In-memory domain dataclasses and scenario container state for supply operations."""

import threading
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date

from app.models.analytics import DecisionAuditEntry, RedistributionProposal
from app.models.common import FacilityType, ScenarioId


@dataclass(slots=True)
class FacilityRecord:
    """Domain record describing a healthcare facility and storage capacity."""

    facility_id: str
    name: str
    facility_type: FacilityType
    region: str
    lat: float
    lng: float
    cold_chain: bool
    storage_capacity_units: int


@dataclass(slots=True)
class MedicineRecord:
    """Domain record describing a tracked medicine and cold-chain metadata."""

    medicine_id: str
    name: str
    generic_name: str
    category: str
    unit: str
    cold_chain_required: bool
    lead_time_days: int
    unit_cost_usd: float


@dataclass(slots=True)
class BatchRecord:
    """Batch-level stock record for FEFO expiry and transfer tracking."""

    facility_id: str
    medicine_id: str
    batch_id: str
    quantity: int
    expiry_date: date
    received_date: date


@dataclass(slots=True)
class ConsumptionRecord:
    """Daily facility consumption observation used in EWMA forecasting."""

    date: date
    facility_id: str
    medicine_id: str
    units_consumed: int


@dataclass(slots=True)
class ScenarioStore:
    """Thread-safe in-memory state container for one active supply scenario."""

    scenario: ScenarioId
    as_of_date: date
    facilities: list[FacilityRecord]
    medicines: dict[str, MedicineRecord]
    batches: list[BatchRecord]
    consumption: dict[tuple[str, str], list[ConsumptionRecord]] = field(
        default_factory=dict
    )
    distances: dict[tuple[str, str], tuple[float, float]] = field(
        default_factory=dict
    )
    proposals: list[RedistributionProposal] | None = None
    audit_log: list[DecisionAuditEntry] = field(default_factory=list)
    lock: threading.RLock = field(
        default_factory=threading.RLock, repr=False, compare=False
    )


@dataclass(frozen=True, slots=True)
class SeededMetadataIndex:
    """Lookup index aggregated from seeded scenarios for uploaded batch enrichment."""

    facilities: dict[str, FacilityRecord]
    medicines: dict[str, MedicineRecord]
    consumption: dict[tuple[str, str], list[ConsumptionRecord]]
    distances: dict[tuple[str, str], tuple[float, float]]
    reference_date: date


def group_batches_by_pair(
    batches: Sequence[BatchRecord],
    facility_id: str | None = None,
    medicine_id: str | None = None,
) -> dict[tuple[str, str], list[BatchRecord]]:
    """Group inventory batches by (facility_id, medicine_id) with optional filtering."""
    grouped: dict[tuple[str, str], list[BatchRecord]] = defaultdict(list)
    for batch in batches:
        if facility_id and batch.facility_id != facility_id:
            continue
        if medicine_id and batch.medicine_id != medicine_id:
            continue
        grouped[(batch.facility_id, batch.medicine_id)].append(batch)
    return grouped

