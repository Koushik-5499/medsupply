from collections import defaultdict

from app.data.records import BatchRecord, ScenarioStore
from app.data.repository import InMemorySupplyRepository
from app.models.common import ScenarioId
from app.models.facility import FacilitiesResponse, Facility
from app.models.inventory import (
    InventoryBatch,
    InventoryItem,
    InventoryResponse,
    UploadInventoryResponse,
)

CRITICAL_STOCKOUT_THRESHOLD_DAYS = 7.0


def _avg_daily_consumption(store: ScenarioStore, facility_id: str, medicine_id: str) -> float:
    history = store.consumption.get((facility_id, medicine_id), [])
    if not history:
        return 0.0
    return sum(point.units_consumed for point in history) / len(history)


def list_facilities(
    repo: InMemorySupplyRepository, scenario: ScenarioId | None = None
) -> FacilitiesResponse:
    """Return facility metadata, stock totals, critical alert counts, and distances."""
    store = repo.get_store(scenario)

    stock_by_facility: dict[str, int] = defaultdict(int)
    stock_by_pair: dict[tuple[str, str], int] = defaultdict(int)
    for batch in store.batches:
        stock_by_facility[batch.facility_id] += batch.quantity
        stock_by_pair[(batch.facility_id, batch.medicine_id)] += batch.quantity

    critical_by_facility: dict[str, int] = defaultdict(int)
    for (fac_id, med_id), qty in stock_by_pair.items():
        if qty <= 0:
            critical_by_facility[fac_id] += 1
            continue
        avg_daily = _avg_daily_consumption(store, fac_id, med_id)
        if avg_daily > 0 and (qty / avg_daily) <= CRITICAL_STOCKOUT_THRESHOLD_DAYS:
            critical_by_facility[fac_id] += 1

    facilities: list[Facility] = []
    for fac in store.facilities:
        distances_km = {
            other.facility_id: store.distances.get((fac.facility_id, other.facility_id), (0.0, 0.0))[0]
            for other in store.facilities
        }
        transit_hours = {
            other.facility_id: store.distances.get((fac.facility_id, other.facility_id), (0.0, 0.0))[1]
            for other in store.facilities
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
        scenario=store.scenario,
        as_of_date=store.as_of_date.isoformat(),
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
    fac_map = {fac.facility_id: fac for fac in store.facilities}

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
        med = store.medicines.get(med_id)

        batch_models = [
            InventoryBatch(
                batch_id=b.batch_id,
                quantity=b.quantity,
                expiry_date=b.expiry_date.isoformat(),
                days_to_expiry=(b.expiry_date - store.as_of_date).days,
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
        scenario=store.scenario,
        as_of_date=store.as_of_date.isoformat(),
        count=len(items),
        items=items,
    )


def upload_inventory_csv(
    repo: InMemorySupplyRepository,
    raw_bytes: bytes,
    filename: str,
    scenario_name: ScenarioId = "uploaded",
) -> UploadInventoryResponse:
    """Validate and replace inventory dataset in memory."""
    return repo.replace_inventory_from_csv(
        raw_bytes=raw_bytes,
        filename=filename,
        scenario_name=scenario_name,
    )
