"""Upload envelope, header, row-type, and formula-injection CSV validation."""

from __future__ import annotations

import csv
import io
import re
from collections.abc import Mapping
from datetime import date

from fastapi import status

from app.core.exceptions import AppError
from app.data.records import BatchRecord, SeededMetadataIndex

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


def _check_upload_content_type(content_type: str | None) -> None:
    if content_type is None:
        return
    mime_type = content_type.split(";", 1)[0].strip().lower()
    if mime_type and mime_type not in ALLOWED_CSV_CONTENT_TYPES:
        raise _csv_error(
            f"Unsupported CSV content type '{mime_type}'.",
            extra={"allowed_content_types": sorted(ALLOWED_CSV_CONTENT_TYPES)},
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
    _check_upload_content_type(content_type)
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
    row_num: int, raw_row: Mapping[str | None, object]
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
    raw_row: Mapping[str | None, object],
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


def _row_has_data(raw_row: Mapping[str | None, object]) -> bool:
    if raw_row.get(None) is not None:
        return True
    return any(
        bool(str(v).strip() if v is not None else "")
        for k, v in raw_row.items()
        if k is not None
    )


def _record_parsed_batch(
    parsed: BatchRecord | dict[str, str | int],
    row_num: int,
    metadata: SeededMetadataIndex,
    batches: list[BatchRecord],
    warnings: list[str],
    row_errors: list[dict[str, str | int]],
) -> None:
    if isinstance(parsed, dict):
        row_errors.append(parsed)
        return
    if parsed.facility_id not in metadata.facilities or parsed.medicine_id not in metadata.medicines:
        warnings.append(
            f"Row {row_num}: using fallback metadata for {parsed.facility_id}/{parsed.medicine_id}."
        )
    batches.append(parsed)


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
        _record_parsed_batch(
            parsed, row_num, metadata, batches, warnings, row_errors
        )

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

