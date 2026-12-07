import csv
import io
import math
import re
import threading
from datetime import UTC, date, datetime
from pathlib import Path
from typing import cast

from fastapi import status

from app.core.exceptions import AppError
from app.data.records import (
    BatchRecord,
    ConsumptionRecord,
    FacilityRecord,
    MedicineRecord,
    ScenarioStore,
)
from app.models.common import FacilityType, ScenarioId
from app.models.inventory import UploadInventoryResponse

REQUIRED_UPLOAD_COLUMNS: tuple[str, ...] = (
    "facility_id",
    "medicine_id",
    "batch_id",
    "quantity",
    "expiry_date",
)
ALLOWED_CSV_CONTENT_TYPES: frozenset[str] = frozenset(
    {
        "text/csv",
        "application/csv",
        "application/vnd.ms-excel",
        "text/plain",
    }
)
_FORMULA_PREFIXES: tuple[str, ...] = ("=", "+", "-", "@")
_SAFE_CSV_ID_PATTERN = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
DEFAULT_AS_OF_DATE = date(2026, 12, 7)


def _is_formula_injection(raw_value: str) -> bool:
    """Detect spreadsheet formula prefixes (=, +, -, @ or leading control tabs/CR)."""
    if not raw_value:
        return False
    if raw_value.startswith(("\t", "\r")):
        return True
    stripped = raw_value.lstrip(" \t\r\n")
    return stripped.startswith(_FORMULA_PREFIXES)


def _parse_bool(raw: str) -> bool:
    return raw.strip().lower() in {"true", "1", "yes"}


def _parse_iso_date(raw: str) -> date:
    return date.fromisoformat(raw.strip())


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius_km = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = (
        math.sin(dp / 2) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    )
    return 2.0 * earth_radius_km * math.asin(math.sqrt(a))


def _load_csv_rows(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        raise FileNotFoundError(f"Required sample data file missing: {path}")
    with path.open("r", encoding="utf-8", newline="") as handle:
        return [
            {k.strip(): (v.strip() if v is not None else "") for k, v in row.items() if k}
            for row in csv.DictReader(handle)
        ]


def _load_scenario_dir(scenario: ScenarioId, directory: Path) -> ScenarioStore:
    fac_rows = _load_csv_rows(directory / "facilities.csv")
    med_rows = _load_csv_rows(directory / "medicines.csv")
    inv_rows = _load_csv_rows(directory / "inventory.csv")
    cons_rows = _load_csv_rows(directory / "consumption_history.csv")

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
        for r in fac_rows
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
        for r in med_rows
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
        for r in inv_rows
    ]

    consumption: dict[tuple[str, str], list[ConsumptionRecord]] = {}
    max_cons_date: date | None = None
    for r in cons_rows:
        rec_date = _parse_iso_date(r["date"])
        if max_cons_date is None or rec_date > max_cons_date:
            max_cons_date = rec_date
        key = (r["facility_id"], r["medicine_id"])
        consumption.setdefault(key, []).append(
            ConsumptionRecord(
                date=rec_date,
                facility_id=r["facility_id"],
                medicine_id=r["medicine_id"],
                units_consumed=int(r["units_consumed"]),
            )
        )
    for records in consumption.values():
        records.sort(key=lambda item: item.date)

    distances: dict[tuple[str, str], tuple[float, float]] = {}
    dist_path = directory / "distance_matrix.csv"
    if dist_path.exists():
        for r in _load_csv_rows(dist_path):
            distances[(r["from_facility_id"], r["to_facility_id"])] = (
                float(r["distance_km"]),
                float(r["transit_hours"]),
            )
    else:
        for f1 in facilities:
            for f2 in facilities:
                if f1.facility_id == f2.facility_id:
                    distances[(f1.facility_id, f2.facility_id)] = (0.0, 0.0)
                else:
                    road_km = round(
                        _haversine_km(f1.lat, f1.lng, f2.lat, f2.lng) * 1.25, 1
                    )
                    hours = round(max(0.5, road_km / 35.0), 1)
                    distances[(f1.facility_id, f2.facility_id)] = (road_km, hours)

    return ScenarioStore(
        scenario=scenario,
        as_of_date=max_cons_date or DEFAULT_AS_OF_DATE,
        facilities=facilities,
        medicines=medicines,
        batches=batches,
        consumption=consumption,
        distances=distances,
    )


class InMemorySupplyRepository:
    """In-memory repository storing seeded and uploaded supply-chain scenarios."""

    def __init__(
        self,
        sample_data_dir: Path,
        default_scenario: ScenarioId = "challenge",
        max_upload_bytes: int = 1024 * 1024,
        max_upload_rows: int = 5000,
    ) -> None:
        self._sample_data_dir = sample_data_dir
        self._default_scenario: ScenarioId = default_scenario
        self._max_upload_bytes = max_upload_bytes
        self._max_upload_rows = max_upload_rows
        self._active_scenario: ScenarioId = default_scenario
        self._stores: dict[ScenarioId, ScenarioStore] = {}
        self._lock = threading.RLock()
        self.reload_seeded()

    def reload_seeded(self) -> None:
        """Load challenge and extended CSV scenarios cleanly into memory."""
        with self._lock:
            self._stores.clear()
            for scenario_name in ("challenge", "extended"):
                sid = cast(ScenarioId, scenario_name)
                scenario_dir = self._sample_data_dir / scenario_name
                if scenario_dir.exists():
                    self._stores[sid] = _load_scenario_dir(sid, scenario_dir)
            self._active_scenario = (
                self._default_scenario
                if self._default_scenario in self._stores
                else next(iter(self._stores), "challenge")
            )

    @property
    def active_scenario(self) -> ScenarioId:
        with self._lock:
            return self._active_scenario

    def available_scenarios(self) -> list[ScenarioId]:
        order: tuple[ScenarioId, ...] = ("challenge", "extended", "uploaded")
        with self._lock:
            return [s for s in order if s in self._stores]

    def get_store(self, scenario: ScenarioId | None = None) -> ScenarioStore:
        with self._lock:
            target = scenario or self._active_scenario
            store = self._stores.get(target)
            if store is None:
                message = (
                    "No uploaded CSV dataset is active yet. Upload inventory.csv first."
                    if target == "uploaded"
                    else f"Scenario '{target}' is not loaded."
                )
                raise AppError(
                    status_code=status.HTTP_404_NOT_FOUND,
                    code="INVALID_SCENARIO",
                    message=message,
                    details={"scenario": target},
                )
            return store

    def replace_inventory_from_csv(
        self,
        raw_bytes: bytes,
        filename: str,
        scenario_name: ScenarioId = "uploaded",
        content_type: str | None = None,
    ) -> UploadInventoryResponse:
        """Validate uploaded inventory.csv and store/replace the uploaded scenario."""
        if scenario_name != "uploaded":
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_QUERY_PARAM",
                message="CSV uploads may only target the 'uploaded' scenario.",
                details={"allowed_scenarios": ["uploaded"]},
            )

        clean_name = (filename or "").strip()
        if not clean_name.lower().endswith(".csv"):
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message="Uploaded file must have a .csv file extension.",
                details={"filename": clean_name},
            )

        if content_type is not None:
            mime_type = content_type.split(";", 1)[0].strip().lower()
            if mime_type and mime_type not in ALLOWED_CSV_CONTENT_TYPES:
                raise AppError(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    code="INVALID_CSV_FORMAT",
                    message=f"Unsupported CSV content type '{mime_type}'.",
                    details={"allowed_content_types": sorted(ALLOWED_CSV_CONTENT_TYPES)},
                )

        if len(raw_bytes) == 0:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message="Uploaded CSV file is empty.",
                details={"missing_columns": [], "row_errors": []},
            )

        if len(raw_bytes) > self._max_upload_bytes:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message=(
                    f"Uploaded CSV exceeds maximum size of "
                    f"{self._max_upload_bytes // 1024} KB."
                ),
                details={"max_bytes": self._max_upload_bytes, "size": len(raw_bytes)},
            )

        try:
            text = raw_bytes.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message="Uploaded file must be valid UTF-8 encoded CSV.",
                details={"error": "invalid_utf8"},
            ) from exc

        reader = csv.DictReader(io.StringIO(text))
        raw_fieldnames = [f.strip() for f in (reader.fieldnames or [])]
        fieldnames = [f for f in raw_fieldnames if f]
        if not fieldnames:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message="Uploaded CSV must contain a header row.",
                details={"missing_columns": list(REQUIRED_UPLOAD_COLUMNS)},
            )
        if any(not f for f in raw_fieldnames) or len(fieldnames) != len(set(fieldnames)):
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message="Uploaded CSV header contains empty or duplicate column names.",
                details={"missing_columns": [], "row_errors": []},
            )
        if len(fieldnames) > 25:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message="Uploaded CSV contains too many columns.",
                details={"max_columns": 25, "column_count": len(fieldnames)},
            )

        missing = [col for col in REQUIRED_UPLOAD_COLUMNS if col not in fieldnames]
        if missing:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message=f"Uploaded CSV is missing required column(s): {', '.join(missing)}.",
                details={"missing_columns": missing, "row_errors": []},
            )

        # Build baseline metadata lookup across loaded seeded scenarios
        known_facilities: dict[str, FacilityRecord] = {}
        known_medicines: dict[str, MedicineRecord] = {}
        known_consumption: dict[tuple[str, str], list[ConsumptionRecord]] = {}
        known_distances: dict[tuple[str, str], tuple[float, float]] = {}
        reference_date = DEFAULT_AS_OF_DATE

        with self._lock:
            for seeded_id in ("challenge", "extended"):
                seeded = self._stores.get(cast(ScenarioId, seeded_id))
                if not seeded:
                    continue
                reference_date = seeded.as_of_date
                for fac in seeded.facilities:
                    known_facilities.setdefault(fac.facility_id, fac)
                for med_id, med in seeded.medicines.items():
                    known_medicines.setdefault(med_id, med)
                for key, cons in seeded.consumption.items():
                    known_consumption.setdefault(key, list(cons))
                for pair, dist in seeded.distances.items():
                    known_distances.setdefault(pair, dist)

        batches: list[BatchRecord] = []
        seen_batches: set[tuple[str, str, str]] = set()
        warnings: list[str] = []
        row_errors: list[dict[str, str | int]] = []
        rows_processed = 0

        for row_num, raw_row in enumerate(reader, start=2):
            extra_cells = raw_row.get(None)
            raw_cells = {
                k.strip(): (v if v is not None else "")
                for k, v in raw_row.items()
                if k
            }
            if not any(val.strip() for val in raw_cells.values()) and not extra_cells:
                continue

            rows_processed += 1
            if rows_processed > self._max_upload_rows:
                raise AppError(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    code="INVALID_CSV_FORMAT",
                    message=(
                        f"Uploaded CSV exceeds maximum limit of "
                        f"{self._max_upload_rows} data rows."
                    ),
                    details={"max_rows": self._max_upload_rows},
                )

            if extra_cells:
                extra_list = (
                    extra_cells if isinstance(extra_cells, list) else [str(extra_cells)]
                )
                blocked_extra = next(
                    (
                        val
                        for val in extra_list
                        if _is_formula_injection(str(val))
                    ),
                    None,
                )
                row_errors.append(
                    {
                        "row": row_num,
                        "column": "extra",
                        "message": (
                            "Potential CSV formula injection blocked in overflow column."
                            if blocked_extra is not None
                            else "CSV row contains more columns than defined in header."
                        ),
                    }
                )
                continue

            # Block spreadsheet formula injection (=, +, -, @) before parsing fields.
            injection_col: str | None = None
            for col_name, raw_val in raw_cells.items():
                if _is_formula_injection(raw_val):
                    if col_name == "quantity":
                        try:
                            parsed_num = int(raw_val.strip())
                            if parsed_num < 0:
                                continue
                        except ValueError:
                            pass
                    injection_col = col_name
                    break

            if injection_col is not None:
                row_errors.append(
                    {
                        "row": row_num,
                        "column": injection_col,
                        "message": (
                            f"Potential CSV formula injection blocked in column "
                            f"'{injection_col}'."
                        ),
                    }
                )
                continue

            cleaned = {k: v.strip() for k, v in raw_cells.items()}
            fac_id = cleaned.get("facility_id", "")
            med_id = cleaned.get("medicine_id", "")
            batch_id = cleaned.get("batch_id", "")

            if (
                not _SAFE_CSV_ID_PATTERN.match(fac_id)
                or not _SAFE_CSV_ID_PATTERN.match(med_id)
                or not _SAFE_CSV_ID_PATTERN.match(batch_id)
            ):
                row_errors.append(
                    {
                        "row": row_num,
                        "message": (
                            "facility_id, medicine_id, and batch_id must match "
                            "alphanumeric/dash/underscore format (1-64 chars)."
                        ),
                    }
                )
                continue

            qty_raw = cleaned.get("quantity", "")
            try:
                qty = int(qty_raw)
                if qty < 0 or qty > 10_000_000:
                    raise ValueError("out of bounds")
            except ValueError:
                row_errors.append(
                    {
                        "row": row_num,
                        "column": "quantity",
                        "message": f"Invalid non-negative integer quantity '{qty_raw}'.",
                    }
                )
                continue

            exp_raw = cleaned.get("expiry_date", "")
            try:
                exp_date = _parse_iso_date(exp_raw)
            except ValueError:
                row_errors.append(
                    {
                        "row": row_num,
                        "column": "expiry_date",
                        "message": f"Invalid ISO date '{exp_raw}'; expected YYYY-MM-DD.",
                    }
                )
                continue

            rec_raw = cleaned.get("received_date", "")
            if rec_raw:
                try:
                    rec_date = _parse_iso_date(rec_raw)
                except ValueError:
                    row_errors.append(
                        {
                            "row": row_num,
                            "column": "received_date",
                            "message": f"Invalid ISO date '{rec_raw}'; expected YYYY-MM-DD.",
                        }
                    )
                    continue
            else:
                rec_date = reference_date

            batch_key = (fac_id, med_id, batch_id)
            if batch_key in seen_batches:
                row_errors.append(
                    {
                        "row": row_num,
                        "column": "batch_id",
                        "message": (
                            f"Duplicate batch '{batch_id}' for {fac_id}/{med_id}; "
                            "each (facility_id, medicine_id, batch_id) row must be unique."
                        ),
                    }
                )
                continue
            seen_batches.add(batch_key)

            if fac_id not in known_facilities or med_id not in known_medicines:
                warnings.append(
                    f"Row {row_num}: using fallback metadata for {fac_id}/{med_id}."
                )

            batches.append(
                BatchRecord(
                    facility_id=fac_id,
                    medicine_id=med_id,
                    batch_id=batch_id,
                    quantity=qty,
                    expiry_date=exp_date,
                    received_date=rec_date,
                )
            )

        if row_errors:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message=row_errors[0]["message"].__str__(),
                details={"missing_columns": [], "row_errors": row_errors},
            )

        if rows_processed == 0:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                code="INVALID_CSV_FORMAT",
                message="Uploaded CSV must contain at least one inventory data row.",
                details={"missing_columns": [], "row_errors": []},
            )

        unique_fac_ids = sorted({b.facility_id for b in batches})
        unique_med_ids = sorted({b.medicine_id for b in batches})

        uploaded_facilities: list[FacilityRecord] = []
        for idx, fid in enumerate(unique_fac_ids):
            known_fac = known_facilities.get(fid)
            if known_fac:
                uploaded_facilities.append(known_fac)
            else:
                uploaded_facilities.append(
                    FacilityRecord(
                        facility_id=fid,
                        name=fid,
                        facility_type="clinic",
                        region="Uploaded Network",
                        lat=12.95 + idx * 0.12,
                        lng=77.55 + idx * 0.14,
                        cold_chain=False,
                        storage_capacity_units=1000,
                    )
                )

        uploaded_medicines: dict[str, MedicineRecord] = {}
        for mid in unique_med_ids:
            known_med = known_medicines.get(mid)
            if known_med:
                uploaded_medicines[mid] = known_med
            else:
                uploaded_medicines[mid] = MedicineRecord(
                    medicine_id=mid,
                    name=mid,
                    generic_name=mid,
                    category="Essential Medicine",
                    unit="units",
                    cold_chain_required=False,
                    lead_time_days=7,
                    unit_cost_usd=1.0,
                )

        uploaded_distances: dict[tuple[str, str], tuple[float, float]] = {}
        for f1 in uploaded_facilities:
            for f2 in uploaded_facilities:
                pair = (f1.facility_id, f2.facility_id)
                if pair in known_distances:
                    uploaded_distances[pair] = known_distances[pair]
                elif f1.facility_id == f2.facility_id:
                    uploaded_distances[pair] = (0.0, 0.0)
                else:
                    road_km = round(
                        _haversine_km(f1.lat, f1.lng, f2.lat, f2.lng) * 1.25, 1
                    )
                    hours = round(max(0.5, road_km / 35.0), 1)
                    uploaded_distances[pair] = (road_km, hours)

        uploaded_consumption: dict[tuple[str, str], list[ConsumptionRecord]] = {
            (b.facility_id, b.medicine_id): known_consumption[(b.facility_id, b.medicine_id)]
            for b in batches
            if (b.facility_id, b.medicine_id) in known_consumption
        }

        with self._lock:
            self._stores[scenario_name] = ScenarioStore(
                scenario=scenario_name,
                as_of_date=reference_date,
                facilities=uploaded_facilities,
                medicines=uploaded_medicines,
                batches=batches,
                consumption=uploaded_consumption,
                distances=uploaded_distances,
            )
            self._active_scenario = scenario_name

        return UploadInventoryResponse(
            scenario=scenario_name,
            filename=filename or "inventory.csv",
            rows_processed=rows_processed,
            rows_accepted=len(batches),
            rows_rejected=0,
            facilities_count=len(unique_fac_ids),
            medicines_count=len(unique_med_ids),
            total_units=sum(b.quantity for b in batches),
            warnings=warnings,
            uploaded_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        )
