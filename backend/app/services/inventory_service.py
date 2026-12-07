from collections import defaultdict

from app.data.records import BatchRecord
from app.data.repository import InMemorySupplyRepository
from app.models.common import ScenarioId
from app.models.facility import FacilitiesResponse, Facility
from app.models.inventory import (
    InventoryBatch,
    InventoryItem,
    InventoryResponse,
    UploadInventoryResponse,
)
from app.services.forecasting import RiskThresholds, build_forecasts_for_store


def list_facilities(
    repo: InMemorySupplyRepository,
    scenario: ScenarioId | None = None,
    thresholds: RiskThresholds | None = None,
) -> FacilitiesResponse:
    """Return facility metadata, stock totals, critical alert counts, and distances."""
    store = repo.get_store(scenario)
    with store.lock:
        stock_by_facility: dict[str, int] = defaultdict(int)
        for batch in store.batches:
            stock_by_facility[batch.facility_id] += batch.quantity

        forecasts = build_forecasts_for_store(store, thresholds=thresholds)
        critical_by_facility: dict[str, int] = defaultdict(int)
        for fc in forecasts.forecasts:
            if fc.risk_level == "critical":
                critical_by_facility[fc.facility_id] += 1

        facilities_list = list(store.facilities)
        distances_map = store.distances
        scenario_id = store.scenario
        as_of_date = store.as_of_date

    facilities: list[Facility] = []
    for fac in facilities_list:
        distances_km = {
            other.facility_id: distances_map.get((fac.facility_id, other.facility_id), (0.0, 0.0))[0]
            for other in facilities_list
        }
        transit_hours = {
            other.facility_id: distances_map.get((fac.facility_id, other.facility_id), (0.0, 0.0))[1]
            for other in facilities_list
        }
        facilities.append(
            Facility(
                facility_id=fac.facility_id,
                name=fac.name,
                facility_type=fac.facility_type,
                region=fac.region,
                lat=fac.lat,
                lng=fac.lng,
                cold_chain=fac.cold_chain,
                storage_capacity_units=fac.storage_capacity_units,
                total_stock_units=stock_by_facility[fac.facility_id],
                critical_alerts=critical_by_facility[fac.facility_id],
                distances_km=distances_km,
                transit_hours=transit_hours,
            )
        )

    return FacilitiesResponse(
        scenario=scenario_id,
        as_of_date=as_of_date.isoformat(),
        count=len(facilities),
        facilities=facilities,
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

        grouped: dict[tuple[str, str], list[BatchRecord]] = defaultdict(list)
        for batch in store.batches:
            if facility_id and batch.facility_id != facility_id:
                continue
            if medicine_id and batch.medicine_id != medicine_id:
                continue
            grouped[(batch.facility_id, batch.medicine_id)].append(batch)

    items: list[InventoryItem] = []
    for (fac_id, med_id) in sorted(grouped.keys()):
        raw_batches = sorted(grouped[(fac_id, med_id)], key=lambda b: b.expiry_date)
        fac = fac_map.get(fac_id)
        med = medicines_map.get(med_id)

        batch_models = [
            InventoryBatch(
                batch_id=b.batch_id,
                quantity=b.quantity,
                expiry_date=b.expiry_date.isoformat(),
                days_to_expiry=(b.expiry_date - as_of_date).days,
                received_date=b.received_date.isoformat(),
            )
            for b in raw_batches
        ]

        items.append(
            InventoryItem(
                facility_id=fac_id,
                facility_name=fac.name if fac else fac_id,
                medicine_id=med_id,
                medicine_name=med.name if med else med_id,
                generic_name=med.generic_name if med else med_id,
                category=med.category if med else "Essential Medicine",
                unit=med.unit if med else "units",
                cold_chain_required=med.cold_chain_required if med else False,
                total_quantity=sum(b.quantity for b in batch_models),
                earliest_expiry_date=(
                    batch_models[0].expiry_date if batch_models else None
                ),
                batches=batch_models,
            )
        )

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

