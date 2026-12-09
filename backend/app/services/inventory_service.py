"""Facility summary, FEFO batch grouping, and CSV inventory upload services."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date

from app.data.records import (
    BatchRecord,
    FacilityRecord,
    MedicineRecord,
    group_batches_by_pair,
)
from app.data.repository import InMemorySupplyRepository
from app.models.common import ScenarioId
from app.models.facility import FacilitiesResponse, Facility
from app.models.inventory import (
    InventoryBatch,
    InventoryItem,
    InventoryResponse,
    UploadInventoryResponse,
)
from app.services.forecasting import (
    ForecastQuery,
    RiskThresholds,
    build_forecasts_for_store,
)


@dataclass(frozen=True, slots=True)
class _FacilityMetricSnapshot:
    facilities_list: list[FacilityRecord]
    distances_map: dict[tuple[str, str], tuple[float, float]]
    stock_by_facility: dict[str, int]
    critical_by_facility: dict[str, int]
    scenario_id: ScenarioId
    as_of_date: date


@dataclass(frozen=True, slots=True)
class _InventoryPairInput:
    fac_id: str
    med_id: str
    raw_batches: list[BatchRecord]
    fac: FacilityRecord | None
    med: MedicineRecord | None
    as_of_date: date


def _collect_facility_snapshot(
    repo: InMemorySupplyRepository,
    scenario: ScenarioId | None,
    thresholds: RiskThresholds | None,
) -> _FacilityMetricSnapshot:
    store = repo.get_store(scenario)
    with store.lock:
        stock_by_facility: dict[str, int] = defaultdict(int)
        for batch in store.batches:
            stock_by_facility[batch.facility_id] += batch.quantity

        forecasts = build_forecasts_for_store(store, ForecastQuery(thresholds=thresholds))
        critical_by_facility: dict[str, int] = defaultdict(int)
        for fc in forecasts.forecasts:
            if fc.risk_level == "critical":
                critical_by_facility[fc.facility_id] += 1

        return _FacilityMetricSnapshot(
            facilities_list=list(store.facilities),
            distances_map=store.distances,
            stock_by_facility=stock_by_facility,
            critical_by_facility=critical_by_facility,
            scenario_id=store.scenario,
            as_of_date=store.as_of_date,
        )


def _to_facility_model(fac: FacilityRecord, snap: _FacilityMetricSnapshot) -> Facility:
    return Facility(
        facility_id=fac.facility_id,
        name=fac.name,
        facility_type=fac.facility_type,
        region=fac.region,
        lat=fac.lat,
        lng=fac.lng,
        cold_chain=fac.cold_chain,
        storage_capacity_units=fac.storage_capacity_units,
        total_stock_units=snap.stock_by_facility[fac.facility_id],
        critical_alerts=snap.critical_by_facility[fac.facility_id],
        distances_km={
            other.facility_id: snap.distances_map.get(
                (fac.facility_id, other.facility_id), (0.0, 0.0)
            )[0]
            for other in snap.facilities_list
        },
        transit_hours={
            other.facility_id: snap.distances_map.get(
                (fac.facility_id, other.facility_id), (0.0, 0.0)
            )[1]
            for other in snap.facilities_list
        },
    )


def list_facilities(
    repo: InMemorySupplyRepository,
    scenario: ScenarioId | None = None,
    thresholds: RiskThresholds | None = None,
) -> FacilitiesResponse:
    """Return facility metadata, stock totals, critical alert counts, and distances."""
    snap = _collect_facility_snapshot(repo, scenario, thresholds)
    facilities = [_to_facility_model(fac, snap) for fac in snap.facilities_list]
    return FacilitiesResponse(
        scenario=snap.scenario_id,
        as_of_date=snap.as_of_date.isoformat(),
        count=len(facilities),
        facilities=facilities,
    )


def _resolve_facility_and_medicine(
    fac_id: str,
    med_id: str,
    fac: FacilityRecord | None,
    med: MedicineRecord | None,
) -> tuple[str, str, str, str, str, bool]:
    facility_name = fac.name if fac else fac_id
    medicine_name = med.name if med else med_id
    generic_name = med.generic_name if med else med_id
    category = med.category if med else "Essential Medicine"
    unit = med.unit if med else "units"
    cold_chain = med.cold_chain_required if med else False
    return facility_name, medicine_name, generic_name, category, unit, cold_chain


def _build_inventory_item(params: _InventoryPairInput) -> InventoryItem:
    sorted_batches = sorted(params.raw_batches, key=lambda b: b.expiry_date)
    batch_models = [
        InventoryBatch(
            batch_id=b.batch_id,
            quantity=b.quantity,
            expiry_date=b.expiry_date.isoformat(),
            days_to_expiry=(b.expiry_date - params.as_of_date).days,
            received_date=b.received_date.isoformat(),
        )
        for b in sorted_batches
    ]
    facility_name, medicine_name, generic_name, category, unit, cold_chain = (
        _resolve_facility_and_medicine(
            params.fac_id, params.med_id, params.fac, params.med
        )
    )
    return InventoryItem(
        facility_id=params.fac_id,
        facility_name=facility_name,
        medicine_id=params.med_id,
        medicine_name=medicine_name,
        generic_name=generic_name,
        category=category,
        unit=unit,
        cold_chain_required=cold_chain,
        total_quantity=sum(b.quantity for b in batch_models),
        earliest_expiry_date=(batch_models[0].expiry_date if batch_models else None),
        batches=batch_models,
    )


def list_inventory(
    repo: InMemorySupplyRepository,
    scenario: ScenarioId | None = None,
    facility_id: str | None = None,
    medicine_id: str | None = None,
) -> InventoryResponse:
    """Return inventory grouped by (facility, medicine) with FEFO-sorted batches."""
    store = repo.get_store(scenario)
    with store.lock:
        fac_map = {fac.facility_id: fac for fac in store.facilities}
        medicines_map = store.medicines
        as_of_date = store.as_of_date
        scenario_id = store.scenario
        grouped = group_batches_by_pair(store.batches, facility_id, medicine_id)

    items = [
        _build_inventory_item(
            _InventoryPairInput(
                fac_id=fac_id,
                med_id=med_id,
                raw_batches=grouped[(fac_id, med_id)],
                fac=fac_map.get(fac_id),
                med=medicines_map.get(med_id),
                as_of_date=as_of_date,
            )
        )
        for fac_id, med_id in sorted(grouped.keys())
    ]
    return InventoryResponse(
        scenario=scenario_id,
        as_of_date=as_of_date.isoformat(),
        count=len(items),
        items=items,
    )


def upload_inventory_csv(
    repo: InMemorySupplyRepository,
    raw_bytes: bytes,
    filename: str,
    scenario_name: ScenarioId = "uploaded",
    content_type: str | None = None,
) -> UploadInventoryResponse:
    """Validate and replace inventory dataset in memory."""
    return repo.replace_inventory_from_csv(
        raw_bytes=raw_bytes,
        filename=filename,
        scenario_name=scenario_name,
        content_type=content_type,
    )
