"""Factory constructors for CSV upload validation errors."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Self

from app.core.exceptions import InvalidCsvFormatError

BYTES_PER_KB = 1024


class CsvUploadValidationError(InvalidCsvFormatError):
    """Domain-specific CSV upload error builders keeping message strings encapsulated."""

    @classmethod
    def from_parts(
        cls,
        message: str,
        *,
        missing_columns: list[str] | None = None,
        row_errors: list[dict[str, str | int]] | None = None,
        extra: dict[str, object] | None = None,
    ) -> Self:
        """Construct an InvalidCsvFormatError with optional structured details."""
        details: dict[str, object] = {}
        if missing_columns is not None:
            details["missing_columns"] = missing_columns
        if row_errors is not None:
            details["row_errors"] = row_errors
        if extra:
            details.update(extra)
        return cls(message=message, details=details)

    @classmethod
    def unsupported_content_type(cls, mime_type: str, allowed: Iterable[str]) -> Self:
        """Build an error for an unaccepted upload Content-Type."""
        return cls.from_parts(
            f"Unsupported CSV content type '{mime_type}'.",
            extra={"allowed_content_types": sorted(allowed)},
        )

    @classmethod
    def missing_csv_extension(cls, filename: str) -> Self:
        """Build an error when an uploaded filename lacks a .csv suffix."""
        return cls.from_parts(
            "Uploaded file must have a .csv file extension.",
            extra={"filename": filename},
        )

    @classmethod
    def empty_file(cls) -> Self:
        """Build an error when an uploaded CSV file has zero bytes."""
        return cls.from_parts(
            "Uploaded CSV file is empty.", missing_columns=[], row_errors=[]
        )

    @classmethod
    def exceeds_max_size(cls, max_bytes: int, actual_bytes: int) -> Self:
        """Build an error when upload byte size exceeds configuration limits."""
        return cls.from_parts(
            f"Uploaded CSV exceeds maximum size of {max_bytes // BYTES_PER_KB} KB.",
            extra={"max_bytes": max_bytes, "size": actual_bytes},
        )

    @classmethod
    def invalid_utf8(cls) -> Self:
        """Build an error when uploaded bytes cannot be decoded as UTF-8."""
        return cls.from_parts(
            "Uploaded file must be valid UTF-8 encoded CSV.",
            extra={"error": "invalid_utf8"},
        )

    @classmethod
    def too_many_columns(cls, max_columns: int, column_count: int) -> Self:
        """Build an error when header width exceeds the column safety cap."""
        return cls.from_parts(
            "Uploaded CSV contains too many columns.",
            extra={"max_columns": max_columns, "column_count": column_count},
        )

    @classmethod
    def missing_columns(cls, ordered_missing: list[str]) -> Self:
        """Build an error listing required upload columns missing from the header."""
        return cls.from_parts(
            f"Uploaded CSV is missing required column(s): {', '.join(ordered_missing)}.",
            missing_columns=ordered_missing,
            row_errors=[],
        )

    @classmethod
    def missing_header(cls, required_columns: Iterable[str]) -> Self:
        """Build an error when a CSV upload lacks any non-empty header row."""
        return cls.from_parts(
            "Uploaded CSV must contain a header row.",
            missing_columns=list(required_columns),
        )

    @classmethod
    def invalid_header_names(cls) -> Self:
        """Build an error for empty or duplicate header column names."""
        return cls.from_parts(
            "Uploaded CSV header contains empty or duplicate column names.",
            missing_columns=[],
            row_errors=[],
        )

    @classmethod
    def too_many_rows(cls, max_rows: int) -> Self:
        """Build an error when non-empty data rows exceed max_upload_rows."""
        return cls.from_parts(
            f"Uploaded CSV exceeds maximum limit of {max_rows} data rows.",
            extra={"max_rows": max_rows},
        )

    @classmethod
    def from_row_errors(cls, row_errors: list[dict[str, str | int]]) -> Self:
        """Build an error surfacing parsed cell errors while capping inline detail."""
        return cls.from_parts(
            str(row_errors[0]["message"]),
            missing_columns=[],
            row_errors=row_errors,
        )

    @classmethod
    def empty_rows(cls) -> Self:
        """Build an error when the CSV contains only headers and blank rows."""
        return cls.from_parts(
            "Uploaded CSV must contain at least one inventory data row.",
            missing_columns=[],
            row_errors=[],
        )
