"""CSV scenario loading, road distance estimation, and uploaded store setup."""

from __future__ import annotations

import csv
from datetime import date
from pathlib import Path
from typing import cast

from app.data.geo_distance import build_distance_matrix, compute_road_km_and_hours
from app.data.records import (
    BatchRecord,
    ConsumptionRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
    SeededMetadataIndex,
)
from app.models.common import FacilityType, ScenarioId

__all__ = [
    "DEFAULT_AS_OF_DATE",
    "build_distance_matrix",
    "build_uploaded_scenario_store",
    "compute_road_km_and_hours",
    "load_scenario_dir",
]

DEFAULT_AS_OF_DATE = date(2026, 12, 7)
FALLBACK_BASE_LAT = 12.95
FALLBACK_BASE_LNG = 77.55
FALLBACK_LAT_STEP = 0.12
FALLBACK_LNG_STEP = 0.14
DEFAULT_FACILITY_CAPACITY = 1000
DEFAULT_LEAD_TIME_DAYS = 7


def _parse_bool(raw: str) -> bool:
    return raw.strip().lower() in {"true", "1", "yes"}


def _parse_iso_date(raw: str) -> date:
    return date.fromisoformat(raw.strip())


def _load_csv_rows(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        raise FileNotFoundError(path)
    with path.open("r", encoding="utf-8", newline="") as handle:
        return [
            {
                k.strip(): (v.strip() if v is not None else "")
                for k, v in row.items()
                if k
            }
            for row in csv.DictReader(handle)
        ]


def _load_facilities(directory: Path) -> list[FacilityRecord]:
    return [
        FacilityRecord(
            facility_id=r["facility_id"],
            name=r["name"],
            facility_type=cast(FacilityType, r["facility_type"]),
            region=r["region"],
            lat=float(r["lat"]),
            lng=float(r["lng"]),
            cold_chain=_parse_bool(r["cold_chain"]),
            storage_capacity_units=int(r["storage_capacity_units"]),
        )
        for r in _load_csv_rows(directory / "facilities.csv")
    ]


def _load_medicines(directory: Path) -> dict[str, MedicineRecord]:
    return {
        r["medicine_id"]: MedicineRecord(
            medicine_id=r["medicine_id"],
            name=r["name"],
            generic_name=r["generic_name"],
            category=r["category"],
            unit=r["unit"],
            cold_chain_required=_parse_bool(r["cold_chain_required"]),
            lead_time_days=int(r["lead_time_days"]),
            unit_cost_usd=float(r["unit_cost_usd"]),
        )
        for r in _load_csv_rows(directory / "medicines.csv")
    }


def _load_batches(directory: Path) -> list[BatchRecord]:
    return [
        BatchRecord(
            facility_id=r["facility_id"],
            medicine_id=r["medicine_id"],
            batch_id=r["batch_id"],
            quantity=int(r["quantity"]),
            expiry_date=_parse_iso_date(r["expiry_date"]),
            received_date=_parse_iso_date(r["received_date"]),
        )
        for r in _load_csv_rows(directory / "inventory.csv")
    ]


def _load_known_distances(
    directory: Path,
) -> dict[tuple[str, str], tuple[float, float]] | None:
    dist_path = directory / "distance_matrix.csv"
    if not dist_path.exists():
        return None
    return {
        (r["from_facility_id"], r["to_facility_id"]): (
            float(r["distance_km"]),
            float(r["transit_hours"]),
        )
        for r in _load_csv_rows(dist_path)
    }


def _load_consumption_history(
    cons_rows: list[dict[str, str]],
) -> tuple[dict[tuple[str, str], list[ConsumptionRecord]], date]:
    consumption: dict[tuple[str, str], list[ConsumptionRecord]] = {}
    max_cons_date: date | None = None
    for row in cons_rows:
        rec_date = _parse_iso_date(row["date"])
        if max_cons_date is None or rec_date > max_cons_date:
            max_cons_date = rec_date
        key = (row["facility_id"], row["medicine_id"])
        consumption.setdefault(key, []).append(
            ConsumptionRecord(
                date=rec_date,
                facility_id=row["facility_id"],
                medicine_id=row["medicine_id"],
                units_consumed=int(row["units_consumed"]),
            )
        )
    for records in consumption.values():
        records.sort(key=lambda item: item.date)
    return consumption, max_cons_date or DEFAULT_AS_OF_DATE


def load_scenario_dir(scenario: ScenarioId, directory: Path) -> ScenarioStore:
    """Load one complete seeded scenario directory into a ScenarioStore."""
    facilities = _load_facilities(directory)
    medicines = _load_medicines(directory)
    batches = _load_batches(directory)
    consumption, as_of_date = _load_consumption_history(
        _load_csv_rows(directory / "consumption_history.csv")
    )
    known_distances = _load_known_distances(directory)
    return ScenarioStore(
        scenario=scenario,
        as_of_date=as_of_date,
        facilities=facilities,
        medicines=medicines,
        batches=batches,
        consumption=consumption,
        distances=build_distance_matrix(facilities, known_distances),
    )


def _fallback_facility(fid: str, idx: int) -> FacilityRecord:
    return FacilityRecord(
        facility_id=fid,
        name=fid,
        facility_type="clinic",
        region="Uploaded Network",
        lat=FALLBACK_BASE_LAT + idx * FALLBACK_LAT_STEP,
        lng=FALLBACK_BASE_LNG + idx * FALLBACK_LNG_STEP,
        cold_chain=False,
        storage_capacity_units=DEFAULT_FACILITY_CAPACITY,
    )


def _fallback_medicine(mid: str) -> MedicineRecord:
    return MedicineRecord(
        medicine_id=mid,
        name=mid,
        generic_name=mid,
        category="Essential Medicine",
        unit="units",
        cold_chain_required=False,
        lead_time_days=DEFAULT_LEAD_TIME_DAYS,
        unit_cost_usd=1.0,
    )


def _resolve_uploaded_facilities(
    batches: list[BatchRecord], metadata: SeededMetadataIndex
) -> list[FacilityRecord]:
    unique_fac_ids = sorted({b.facility_id for b in batches})
    return [
        metadata.facilities.get(fid) or _fallback_facility(fid, idx)
        for idx, fid in enumerate(unique_fac_ids)
    ]


def _resolve_uploaded_medicines(
    batches: list[BatchRecord], metadata: SeededMetadataIndex
) -> dict[str, MedicineRecord]:
    unique_med_ids = sorted({b.medicine_id for b in batches})
    return {
        mid: metadata.medicines.get(mid) or _fallback_medicine(mid)
        for mid in unique_med_ids
    }


def _resolve_uploaded_consumption(
    batches: list[BatchRecord], metadata: SeededMetadataIndex
) -> dict[tuple[str, str], list[ConsumptionRecord]]:
    keys = {(b.facility_id, b.medicine_id) for b in batches}
    return {
        key: metadata.consumption[key]
        for key in keys
        if key in metadata.consumption
    }


def build_uploaded_scenario_store(
    scenario_name: ScenarioId,
    batches: list[BatchRecord],
    metadata: SeededMetadataIndex,
) -> ScenarioStore:
    """Build an uploaded ScenarioStore enriched with known facilities and history."""
    uploaded_facilities = _resolve_uploaded_facilities(batches, metadata)
    return ScenarioStore(
        scenario=scenario_name,
        as_of_date=metadata.reference_date,
        facilities=uploaded_facilities,
        medicines=_resolve_uploaded_medicines(batches, metadata),
        batches=batches,
        consumption=_resolve_uploaded_consumption(batches, metadata),
        distances=build_distance_matrix(uploaded_facilities, metadata.distances),
    )
