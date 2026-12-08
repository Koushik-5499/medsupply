"""Cohesive CSV parsing, distance calculation, and upload validation helpers."""

from __future__ import annotations

import csv
import io
import math
import re
from dataclasses import dataclass
from datetime import date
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


@dataclass(frozen=True, slots=True)
class SeededMetadataIndex:
    """Lookup index aggregated from seeded scenarios for uploaded batch enrichment."""

    facilities: dict[str, FacilityRecord]
    medicines: dict[str, MedicineRecord]
    consumption: dict[tuple[str, str], list[ConsumptionRecord]]
    distances: dict[tuple[str, str], tuple[float, float]]
    reference_date: date


def is_formula_injection(raw_value: str) -> bool:
    """Detect spreadsheet formula prefixes (=, +, -, @ or leading control tabs/CR)."""
    if not raw_value:
        return False
    if raw_value.startswith(("\t", "\r")):
        return True
    return raw_value.lstrip(" \t\r\n").startswith(_FORMULA_PREFIXES)


def _csv_error(
    message: str,
    *,
    missing_columns: list[str] | None = None,
    row_errors: list[dict[str, str | int]] | None = None,
    extra: dict[str, object] | None = None,
) -> AppError:
    details: dict[str, object] = {}
    if missing_columns is not None:
        details["missing_columns"] = missing_columns
    if row_errors is not None:
        details["row_errors"] = row_errors
    if extra:
        details.update(extra)
    return AppError(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        code="INVALID_CSV_FORMAT",
        message=message,
        details=details,
    )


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


def build_distance_matrix(
    facilities: list[FacilityRecord],
    known_distances: dict[tuple[str, str], tuple[float, float]] | None = None,
) -> dict[tuple[str, str], tuple[float, float]]:
    """Build directional facility distances, reusing known pairs and haversine fallback."""
    distances: dict[tuple[str, str], tuple[float, float]] = {}
    known = known_distances or {}
    for src in facilities:
        for dst in facilities:
            pair = (src.facility_id, dst.facility_id)
            if pair in known:
                distances[pair] = known[pair]
            elif src.facility_id == dst.facility_id:
                distances[pair] = (0.0, 0.0)
            else:
                distances[pair] = compute_road_km_and_hours(
                    src.lat, src.lng, dst.lat, dst.lng
                )
    return distances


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


def _validate_upload_file_meta(
    raw_bytes: bytes,
    filename: str,
    content_type: str | None,
    max_upload_bytes: int,
) -> str:
    clean_name = (filename or "").strip()
    if not clean_name.lower().endswith(".csv"):
        raise _csv_error(
            "Uploaded file must have a .csv file extension.",
            extra={"filename": clean_name},
        )
    if content_type is not None:
        mime_type = content_type.split(";", 1)[0].strip().lower()
        if mime_type and mime_type not in ALLOWED_CSV_CONTENT_TYPES:
            raise _csv_error(
                f"Unsupported CSV content type '{mime_type}'.",
                extra={"allowed_content_types": sorted(ALLOWED_CSV_CONTENT_TYPES)},
            )
    if not raw_bytes:
        raise _csv_error("Uploaded CSV file is empty.", missing_columns=[], row_errors=[])
    if len(raw_bytes) > max_upload_bytes:
        raise _csv_error(
            f"Uploaded CSV exceeds maximum size of {max_upload_bytes // 1024} KB.",
            extra={"max_bytes": max_upload_bytes, "size": len(raw_bytes)},
        )
    try:
        return raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise _csv_error(
            "Uploaded file must be valid UTF-8 encoded CSV.",
            extra={"error": "invalid_utf8"},
        ) from exc


def _check_missing_and_extra_columns(fieldnames: list[str]) -> None:
    if len(fieldnames) > 25:
        raise _csv_error(
            "Uploaded CSV contains too many columns.",
            extra={"max_columns": 25, "column_count": len(fieldnames)},
        )
    fieldnames_set = set(fieldnames)
    ordered_missing = [col for col in REQUIRED_UPLOAD_COLUMNS if col not in fieldnames_set]
    if ordered_missing:
        raise _csv_error(
            f"Uploaded CSV is missing required column(s): {', '.join(ordered_missing)}.",
            missing_columns=ordered_missing,
            row_errors=[],
        )


def _validate_csv_header(raw_fieldnames_in: list[str] | None) -> None:
    if not raw_fieldnames_in:
        raise _csv_error(
            "Uploaded CSV must contain a header row.",
            missing_columns=list(REQUIRED_UPLOAD_COLUMNS),
        )
    raw_fieldnames = [f.strip() for f in raw_fieldnames_in]
    fieldnames = [f for f in raw_fieldnames if f]
    if not fieldnames:
        raise _csv_error(
            "Uploaded CSV must contain a header row.",
            missing_columns=list(REQUIRED_UPLOAD_COLUMNS),
        )
    if len(raw_fieldnames) != len(fieldnames) or len(fieldnames) != len(set(fieldnames)):
        raise _csv_error(
            "Uploaded CSV header contains empty or duplicate column names.",
            missing_columns=[],
            row_errors=[],
        )
    _check_missing_and_extra_columns(fieldnames)


def validate_upload_envelope(
    raw_bytes: bytes,
    filename: str,
    content_type: str | None,
    max_upload_bytes: int,
) -> csv.DictReader[str]:
    """Validate upload extension, MIME type, byte limit, UTF-8 encoding, and CSV header."""
    text = _validate_upload_file_meta(raw_bytes, filename, content_type, max_upload_bytes)
    reader = csv.DictReader(io.StringIO(text))
    _validate_csv_header(list(reader.fieldnames) if reader.fieldnames else None)
    return reader


def _find_formula_injection_column(raw_cells: dict[str, str]) -> str | None:
    for col_name, raw_val in raw_cells.items():
        if not is_formula_injection(raw_val):
            continue
        if col_name == "quantity":
            try:
                if int(raw_val.strip()) < 0:
                    continue
            except ValueError:
                pass
        return col_name
    return None


def _parse_row_dates(
    cleaned: dict[str, str],
    row_num: int,
    reference_date: date,
) -> tuple[date, date] | dict[str, str | int]:
    exp_raw = cleaned.get("expiry_date", "")
    try:
        exp_date = _parse_iso_date(exp_raw)
    except ValueError:
        return {
            "row": row_num,
            "column": "expiry_date",
            "message": f"Invalid ISO date '{exp_raw}'; expected YYYY-MM-DD.",
        }
    rec_raw = cleaned.get("received_date", "")
    if not rec_raw:
        return exp_date, reference_date
    try:
        return exp_date, _parse_iso_date(rec_raw)
    except ValueError:
        return {
            "row": row_num,
            "column": "received_date",
            "message": f"Invalid ISO date '{rec_raw}'; expected YYYY-MM-DD.",
        }


def _parse_validated_ids(
    cleaned: dict[str, str], row_num: int
) -> tuple[str, str, str] | dict[str, str | int]:
    fac_id = cleaned.get("facility_id", "")
    med_id = cleaned.get("medicine_id", "")
    batch_id = cleaned.get("batch_id", "")
    ids_valid = all(
        _SAFE_CSV_ID_PATTERN.match(val) for val in (fac_id, med_id, batch_id)
    )
    if not ids_valid:
        return {
            "row": row_num,
            "message": (
                "facility_id, medicine_id, and batch_id must match "
                "alphanumeric/dash/underscore format (1-64 chars)."
            ),
        }
    return fac_id, med_id, batch_id


def _parse_batch_quantity(
    qty_raw: str, row_num: int
) -> int | dict[str, str | int]:
    try:
        qty = int(qty_raw)
        if 0 <= qty <= 10_000_000:
            return qty
    except ValueError:
        pass
    return {
        "row": row_num,
        "column": "quantity",
        "message": f"Invalid non-negative integer quantity '{qty_raw}'.",
    }


def _check_row_security_and_structure(
    row_num: int, raw_row: dict[str | None, object]
) -> tuple[dict[str, str] | None, dict[str, str | int] | None]:
    extra_cells = raw_row.get(None)
    if extra_cells:
        extra_list = extra_cells if isinstance(extra_cells, list) else [str(extra_cells)]
        blocked = any(is_formula_injection(str(val)) for val in extra_list)
        msg = (
            "Potential CSV formula injection blocked in overflow column."
            if blocked
            else "CSV row contains more columns than defined in header."
        )
        return None, {"row": row_num, "column": "extra", "message": msg}

    raw_cells = {
        k.strip(): (str(v) if v is not None else "")
        for k, v in raw_row.items()
        if k
    }
    injection_col = _find_formula_injection_column(raw_cells)
    if injection_col is not None:
        return None, {
            "row": row_num,
            "column": injection_col,
            "message": f"Potential CSV formula injection blocked in column '{injection_col}'.",
        }
    return {k: v.strip() for k, v in raw_cells.items()}, None


def _parse_single_upload_row(
    row_num: int,
    raw_row: dict[str | None, object],
    seen_batches: set[tuple[str, str, str]],
    reference_date: date,
) -> BatchRecord | dict[str, str | int]:
    cleaned, sec_err = _check_row_security_and_structure(row_num, raw_row)
    if sec_err is not None or cleaned is None:
        return sec_err or {"row": row_num, "message": "Invalid CSV row."}

    ids_or_err = _parse_validated_ids(cleaned, row_num)
    if isinstance(ids_or_err, dict):
        return ids_or_err
    fac_id, med_id, batch_id = ids_or_err

    qty_or_err = _parse_batch_quantity(cleaned.get("quantity", ""), row_num)
    if isinstance(qty_or_err, dict):
        return qty_or_err

    dates_or_err = _parse_row_dates(cleaned, row_num, reference_date)
    if isinstance(dates_or_err, dict):
        return dates_or_err
    exp_date, rec_date = dates_or_err

    batch_key = (fac_id, med_id, batch_id)
    if batch_key in seen_batches:
        return {
            "row": row_num,
            "column": "batch_id",
            "message": (
                f"Duplicate batch '{batch_id}' for {fac_id}/{med_id}; "
                "each (facility_id, medicine_id, batch_id) row must be unique."
            ),
        }
    seen_batches.add(batch_key)
    return BatchRecord(
        facility_id=fac_id,
        medicine_id=med_id,
        batch_id=batch_id,
        quantity=qty_or_err,
        expiry_date=exp_date,
        received_date=rec_date,
    )


def _row_has_data(raw_row: dict[str | None, object]) -> bool:
    if raw_row.get(None) is not None:
        return True
    return any(
        bool(str(v).strip() if v is not None else "")
        for k, v in raw_row.items()
        if k is not None
    )


def parse_uploaded_batches(
    reader: csv.DictReader[str],
    metadata: SeededMetadataIndex,
    max_upload_rows: int,
) -> tuple[list[BatchRecord], list[str], int]:
    """Validate and parse all CSV data rows into BatchRecord entries and warnings."""
    batches: list[BatchRecord] = []
    seen_batches: set[tuple[str, str, str]] = set()
    warnings: list[str] = []
    row_errors: list[dict[str, str | int]] = []
    rows_processed = 0

    for row_num, raw_row in enumerate(reader, start=2):
        if not _row_has_data(raw_row):
            continue
        rows_processed += 1
        if rows_processed > max_upload_rows:
            raise _csv_error(
                f"Uploaded CSV exceeds maximum limit of {max_upload_rows} data rows.",
                extra={"max_rows": max_upload_rows},
            )
        parsed = _parse_single_upload_row(
            row_num, raw_row, seen_batches, metadata.reference_date
        )
        if isinstance(parsed, dict):
            row_errors.append(parsed)
            continue
        if (
            parsed.facility_id not in metadata.facilities
            or parsed.medicine_id not in metadata.medicines
        ):
            warnings.append(
                f"Row {row_num}: using fallback metadata for {parsed.facility_id}/{parsed.medicine_id}."
            )
        batches.append(parsed)

    if row_errors:
        raise _csv_error(
            str(row_errors[0]["message"]),
            missing_columns=[],
            row_errors=row_errors,
        )
    if rows_processed == 0:
        raise _csv_error(
            "Uploaded CSV must contain at least one inventory data row.",
            missing_columns=[],
            row_errors=[],
        )
    return batches, warnings, rows_processed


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
