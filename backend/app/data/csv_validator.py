"""Upload envelope, header validation, and CSV batch ingestion entrypoints."""

from __future__ import annotations

import csv
import io

from app.data.csv_errors import CsvUploadValidationError
from app.data.csv_row_parser import (
    UploadParseState,
    is_formula_injection,
    parse_single_upload_row,
    record_parsed_batch,
    row_has_data,
)
from app.data.records import BatchRecord, SeededMetadataIndex

__all__ = [
    "ALLOWED_CSV_CONTENT_TYPES",
    "REQUIRED_UPLOAD_COLUMNS",
    "is_formula_injection",
    "parse_uploaded_batches",
    "validate_upload_envelope",
]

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
MAX_CSV_COLUMNS = 25


def _check_upload_content_type(content_type: str | None) -> None:
    if content_type is None:
        return
    mime_type = content_type.split(";", 1)[0].strip().lower()
    if mime_type and mime_type not in ALLOWED_CSV_CONTENT_TYPES:
        raise CsvUploadValidationError.unsupported_content_type(
            mime_type, ALLOWED_CSV_CONTENT_TYPES
        )


def _validate_upload_file_meta(
    raw_bytes: bytes,
    filename: str,
    content_type: str | None,
    max_upload_bytes: int,
) -> str:
    clean_name = (filename or "").strip()
    if not clean_name.lower().endswith(".csv"):
        raise CsvUploadValidationError.missing_csv_extension(clean_name)
    _check_upload_content_type(content_type)
    if not raw_bytes:
        raise CsvUploadValidationError.empty_file()
    if len(raw_bytes) > max_upload_bytes:
        raise CsvUploadValidationError.exceeds_max_size(
            max_upload_bytes, len(raw_bytes)
        )
    try:
        return raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise CsvUploadValidationError.invalid_utf8() from exc


def _check_missing_and_extra_columns(fieldnames: list[str]) -> None:
    if len(fieldnames) > MAX_CSV_COLUMNS:
        raise CsvUploadValidationError.too_many_columns(
            MAX_CSV_COLUMNS, len(fieldnames)
        )
    fieldnames_set = set(fieldnames)
    ordered_missing = [
        col for col in REQUIRED_UPLOAD_COLUMNS if col not in fieldnames_set
    ]
    if ordered_missing:
        raise CsvUploadValidationError.missing_columns(ordered_missing)


def _validate_csv_header(raw_fieldnames_in: list[str] | None) -> None:
    if not raw_fieldnames_in:
        raise CsvUploadValidationError.missing_header(REQUIRED_UPLOAD_COLUMNS)
    raw_fieldnames = [f.strip() for f in raw_fieldnames_in]
    fieldnames = [f for f in raw_fieldnames if f]
    if not fieldnames:
        raise CsvUploadValidationError.missing_header(REQUIRED_UPLOAD_COLUMNS)
    if len(raw_fieldnames) != len(fieldnames) or len(fieldnames) != len(set(fieldnames)):
        raise CsvUploadValidationError.invalid_header_names()
    _check_missing_and_extra_columns(fieldnames)


def validate_upload_envelope(
    raw_bytes: bytes,
    filename: str,
    content_type: str | None,
    max_upload_bytes: int,
) -> csv.DictReader[str]:
    """Validate upload extension, MIME type, size, encoding, and CSV header."""
    text = _validate_upload_file_meta(raw_bytes, filename, content_type, max_upload_bytes)
    reader = csv.DictReader(io.StringIO(text))
    _validate_csv_header(list(reader.fieldnames) if reader.fieldnames else None)
    return reader


def parse_uploaded_batches(
    reader: csv.DictReader[str],
    metadata: SeededMetadataIndex,
    max_upload_rows: int,
) -> tuple[list[BatchRecord], list[str], int]:
    """Validate and parse all CSV data rows into BatchRecord entries and warnings."""
    state = UploadParseState(metadata=metadata)
    rows_processed = 0

    for row_num, raw_row in enumerate(reader, start=2):
        if not row_has_data(raw_row):
            continue
        rows_processed += 1
        if rows_processed > max_upload_rows:
            raise CsvUploadValidationError.too_many_rows(max_upload_rows)
        parsed = parse_single_upload_row(
            row_num, raw_row, state.seen_batches, metadata.reference_date
        )
        record_parsed_batch(parsed, row_num, state)

    if state.row_errors:
        raise CsvUploadValidationError.from_row_errors(state.row_errors)
    if rows_processed == 0:
        raise CsvUploadValidationError.empty_rows()
    return state.batches, state.warnings, rows_processed
