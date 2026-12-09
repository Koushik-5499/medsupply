from dataclasses import dataclass
from datetime import date

from app.data.records import (
    BatchRecord,
    ConsumptionRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
)


@dataclass(frozen=True, slots=True)
class RedistStoreConfig:
    donor_cold_chain: bool = True
    recipient_cold_chain: bool = True
    cold_chain_required: bool = False
    donor_stock: int = 100
    donor_expiry: date = date(2026, 12, 22)
    recipient_stock: int = 5
    transit_hours: float = 2.0


def make_daily_history(
    facility_id: str, medicine_id: str, daily_units: int, as_of: date
) -> list[ConsumptionRecord]:
    return [
        ConsumptionRecord(
            date=date.fromordinal(as_of.toordinal() - i),
            facility_id=facility_id,
            medicine_id=medicine_id,
            units_consumed=daily_units,
        )
        for i in range(13, -1, -1)
    ]


def _build_facilities_and_med(
    opts: RedistStoreConfig,
) -> tuple[list[FacilityRecord], MedicineRecord]:
    facilities = [
        FacilityRecord("FAC-REC", "Clinic Alpha", "clinic", "North", 1.0, 1.0, opts.recipient_cold_chain, 1000),
        FacilityRecord("FAC-DON", "Hospital Beta", "hospital", "Central", 1.2, 1.2, opts.donor_cold_chain, 5000),
    ]
    med = MedicineRecord("MED-TEST", "Test Medicine", "Testinium", "Essential", "units", opts.cold_chain_required, 7, 1.0)
    return facilities, med


def make_redist_store(cfg: RedistStoreConfig | None = None) -> ScenarioStore:
    opts = cfg or RedistStoreConfig()
    as_of = date(2026, 12, 7)
    facilities, med = _build_facilities_and_med(opts)
    batches = [
        BatchRecord("FAC-REC", "MED-TEST", "BAT-R1", opts.recipient_stock, date(2027, 6, 1), date(2026, 11, 1)),
        BatchRecord("FAC-DON", "MED-TEST", "BAT-D1", opts.donor_stock, opts.donor_expiry, date(2026, 6, 1)),
    ]
    return ScenarioStore(
        scenario="challenge",
        as_of_date=as_of,
        facilities=facilities,
        medicines={"MED-TEST": med},
        batches=batches,
        consumption={
            ("FAC-REC", "MED-TEST"): make_daily_history("FAC-REC", "MED-TEST", 2, as_of),
            ("FAC-DON", "MED-TEST"): make_daily_history("FAC-DON", "MED-TEST", 2, as_of),
        },
        distances={
            ("FAC-DON", "FAC-REC"): (45.0, opts.transit_hours),
            ("FAC-REC", "FAC-DON"): (45.0, opts.transit_hours),
        },
    )
