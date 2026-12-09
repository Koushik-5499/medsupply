"""CSV scenario loading, road distance estimation, and uploaded store construction."""

from __future__ import annotations

import csv
import math
from datetime import date
from pathlib import Path
from typing import cast

from app.data.records import (
    BatchRecord,
    ConsumptionRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
    SeededMetadataIndex,
)
from app.models.common import FacilityType, ScenarioId

DEFAULT_AS_OF_DATE = date(2026, 12, 7)


def _parse_bool(raw: str) -> bool:
    return raw.strip().lower() in {"true", "1", "yes"}


def _parse_iso_date(raw: str) -> date:
    return date.fromisoformat(raw.strip())


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius_km = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    arc = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * earth_radius_km * math.asin(math.sqrt(arc))


def compute_road_km_and_hours(
    lat1: float, lng1: float, lat2: float, lng2: float
) -> tuple[float, float]:
    """Estimate road distance (1.25x haversine detour factor) and transit hours."""
    road_km = round(_haversine_km(lat1, lng1, lat2, lng2) * 1.25, 1)
    hours = round(max(0.5, road_km / 35.0), 1)
    return (road_km, hours)


def _resolve_pair_distance(
    src: FacilityRecord,
    dst: FacilityRecord,
    known: dict[tuple[str, str], tuple[float, float]],
) -> tuple[float, float]:
    pair = (src.facility_id, dst.facility_id)
    if pair in known:
        return known[pair]
    if src.facility_id == dst.facility_id:
        return (0.0, 0.0)
    return compute_road_km_and_hours(src.lat, src.lng, dst.lat, dst.lng)


def build_distance_matrix(
    facilities: list[FacilityRecord],
    known_distances: dict[tuple[str, str], tuple[float, float]] | None = None,
) -> dict[tuple[str, str], tuple[float, float]]:
    """Build directional facility distances, reusing known pairs and haversine fallback."""
    known = known_distances or {}
    return {
        (src.facility_id, dst.facility_id): _resolve_pair_distance(src, dst, known)
        for src in facilities
        for dst in facilities
    }


def _load_csv_rows(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        raise FileNotFoundError(f"Required sample data file missing: {path}")
    with path.open("r", encoding="utf-8", newline="") as handle:
        return [
            {k.strip(): (v.strip() if v is not None else "") for k, v in row.items() if k}
            for row in csv.DictReader(handle)
        ]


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
    """Load one complete seeded scenario directory into an immutable-boundary ScenarioStore."""
    facilities = [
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
    medicines = {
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
    batches = [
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
    consumption, as_of_date = _load_consumption_history(
        _load_csv_rows(directory / "consumption_history.csv")
    )
    dist_path = directory / "distance_matrix.csv"
    known_distances = (
        {
            (r["from_facility_id"], r["to_facility_id"]): (
                float(r["distance_km"]),
                float(r["transit_hours"]),
            )
            for r in _load_csv_rows(dist_path)
        }
        if dist_path.exists()
        else None
    )
    return ScenarioStore(
        scenario=scenario,
        as_of_date=as_of_date,
        facilities=facilities,
        medicines=medicines,
        batches=batches,
        consumption=consumption,
        distances=build_distance_matrix(facilities, known_distances),
    )


def build_uploaded_scenario_store(
    scenario_name: ScenarioId,
    batches: list[BatchRecord],
    metadata: SeededMetadataIndex,
) -> ScenarioStore:
    """Build an uploaded ScenarioStore enriched with known facilities, medicines, and history."""
    unique_fac_ids = sorted({b.facility_id for b in batches})
    unique_med_ids = sorted({b.medicine_id for b in batches})

    uploaded_facilities = [
        metadata.facilities.get(fid)
        or FacilityRecord(
            facility_id=fid,
            name=fid,
            facility_type="clinic",
            region="Uploaded Network",
            lat=12.95 + idx * 0.12,
            lng=77.55 + idx * 0.14,
            cold_chain=False,
            storage_capacity_units=1000,
        )
        for idx, fid in enumerate(unique_fac_ids)
    ]
    uploaded_medicines = {
        mid: metadata.medicines.get(mid)
        or MedicineRecord(
            medicine_id=mid,
            name=mid,
            generic_name=mid,
            category="Essential Medicine",
            unit="units",
            cold_chain_required=False,
            lead_time_days=7,
            unit_cost_usd=1.0,
        )
        for mid in unique_med_ids
    }
    uploaded_consumption = {
        (b.facility_id, b.medicine_id): metadata.consumption[(b.facility_id, b.medicine_id)]
        for b in batches
        if (b.facility_id, b.medicine_id) in metadata.consumption
    }
    return ScenarioStore(
        scenario=scenario_name,
        as_of_date=metadata.reference_date,
        facilities=uploaded_facilities,
        medicines=uploaded_medicines,
        batches=batches,
        consumption=uploaded_consumption,
        distances=build_distance_matrix(uploaded_facilities, metadata.distances),
    )
