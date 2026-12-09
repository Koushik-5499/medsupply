"""Row-level CSV parsing, ISO date checks, and formula-injection guards."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date

from app.data.records import BatchRecord, SeededMetadataIndex

MAX_BATCH_QUANTITY = 10_000_000
_FORMULA_PREFIXES: tuple[str, ...] = ("=", "+", "-", "@")
_SAFE_CSV_ID_PATTERN = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


@dataclass(slots=True)
class UploadParseState:
    """Mutable accumulator passed across CSV row parsing iterations."""

    metadata: SeededMetadataIndex
    seen_batches: set[tuple[str, str, str]] = field(default_factory=set)
    batches: list[BatchRecord] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    row_errors: list[dict[str, str | int]] = field(default_factory=list)


def is_formula_injection(raw_value: str) -> bool:
    """Detect spreadsheet formula prefixes (=, +, -, @ or leading control tabs/CR)."""
    if not raw_value:
        return False
    if raw_value.startswith(("\t", "\r")):
        return True
    return raw_value.lstrip(" \t\r\n").startswith(_FORMULA_PREFIXES)


def _is_negative_quantity_literal(col_name: str, raw_val: str) -> bool:
    if col_name != "quantity":
        return False
    try:
        return int(raw_val.strip()) < 0
    except ValueError:
        return False


def _find_formula_injection_column(raw_cells: dict[str, str]) -> str | None:
    for col_name, raw_val in raw_cells.items():
        if not is_formula_injection(raw_val):
            continue
        if _is_negative_quantity_literal(col_name, raw_val):
            continue
        return col_name
    return None


def _check_overflow_columns(
    row_num: int, extra_cells: object
) -> dict[str, str | int]:
    extra_list = extra_cells if isinstance(extra_cells, list) else [str(extra_cells)]
    blocked = any(is_formula_injection(str(val)) for val in extra_list)
    msg = (
        "Potential CSV formula injection blocked in overflow column."
        if blocked
        else "CSV row contains more columns than defined in header."
    )
    return {"row": row_num, "column": "extra", "message": msg}


def check_row_security_and_structure(
    row_num: int, raw_row: Mapping[str | None, object]
) -> tuple[dict[str, str] | None, dict[str, str | int] | None]:
    """Verify no overflow columns or spreadsheet formula injection exist in a row."""
    extra_cells = raw_row.get(None)
    if extra_cells:
        return None, _check_overflow_columns(row_num, extra_cells)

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


def _parse_validated_ids(
    cleaned: dict[str, str], row_num: int
) -> tuple[str, str, str] | dict[str, str | int]:
    fac_id = cleaned.get("facility_id", "")
    med_id = cleaned.get("medicine_id", "")
    batch_id = cleaned.get("batch_id", "")
    if not all(_SAFE_CSV_ID_PATTERN.match(val) for val in (fac_id, med_id, batch_id)):
        return {
            "row": row_num,
            "message": (
                "facility_id, medicine_id, and batch_id must match "
                "alphanumeric/dash/underscore format (1-64 chars)."
            ),
        }
    return fac_id, med_id, batch_id


def _parse_batch_quantity(qty_raw: str, row_num: int) -> int | dict[str, str | int]:
    try:
        qty = int(qty_raw)
    except ValueError:
        qty = -1
    if 0 <= qty <= MAX_BATCH_QUANTITY:
        return qty
    return {
        "row": row_num,
        "column": "quantity",
        "message": f"Invalid non-negative integer quantity '{qty_raw}'.",
    }


def _parse_row_dates(
    cleaned: dict[str, str],
    row_num: int,
    reference_date: date,
) -> tuple[date, date] | dict[str, str | int]:
    exp_raw = cleaned.get("expiry_date", "")
    try:
        exp_date = date.fromisoformat(exp_raw.strip())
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
        return exp_date, date.fromisoformat(rec_raw.strip())
    except ValueError:
        return {
            "row": row_num,
            "column": "received_date",
            "message": f"Invalid ISO date '{rec_raw}'; expected YYYY-MM-DD.",
        }


def parse_single_upload_row(
    row_num: int,
    raw_row: Mapping[str | None, object],
    seen_batches: set[tuple[str, str, str]],
    reference_date: date,
) -> BatchRecord | dict[str, str | int]:
    """Validate and convert one CSV row dict into a BatchRecord or error dict."""
    cleaned, sec_err = check_row_security_and_structure(row_num, raw_row)
    if sec_err is not None or cleaned is None:
        return sec_err or {"row": row_num, "message": "Invalid CSV row."}

    ids_or_err = _parse_validated_ids(cleaned, row_num)
    qty_or_err = _parse_batch_quantity(cleaned.get("quantity", ""), row_num)
    dates_or_err = _parse_row_dates(cleaned, row_num, reference_date)
    if isinstance(ids_or_err, dict):
        return ids_or_err
    if isinstance(qty_or_err, dict):
        return qty_or_err
    if isinstance(dates_or_err, dict):
        return dates_or_err

    fac_id, med_id, batch_id = ids_or_err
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


def row_has_data(raw_row: Mapping[str | None, object]) -> bool:
    """Return True if a DictReader row contains any non-whitespace cell."""
    if raw_row.get(None) is not None:
        return True
    return any(
        bool(str(v).strip() if v is not None else "")
        for k, v in raw_row.items()
        if k is not None
    )


def record_parsed_batch(
    parsed: BatchRecord | dict[str, str | int],
    row_num: int,
    state: UploadParseState,
) -> None:
    """Append a parsed batch record or row error into UploadParseState."""
    if isinstance(parsed, dict):
        state.row_errors.append(parsed)
        return
    known_fac = parsed.facility_id in state.metadata.facilities
    known_med = parsed.medicine_id in state.metadata.medicines
    if not known_fac or not known_med:
        state.warnings.append(
            f"Row {row_num}: using fallback metadata for "
            f"{parsed.facility_id}/{parsed.medicine_id}."
        )
    state.batches.append(parsed)
