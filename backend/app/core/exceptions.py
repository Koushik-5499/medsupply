"""Application exception hierarchy conforming to docs/API_CONTRACT.md."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, Self

from fastapi import status

from app.models.common import ApiErrorCode


class AppError(Exception):
    """Domain error mapped directly to the API_CONTRACT.md error envelope."""

    status_code: int
    code: ApiErrorCode
    message: str
    details: dict[str, Any] | None

    def __init__(
        self,
        *,
        status_code: int,
        code: ApiErrorCode,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        """Initialize an application error with status code and structured metadata."""
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


class UnauthorizedError(AppError):
    """Raised when X-API-Key authentication fails or is omitted."""

    def __init__(self) -> None:
        """Initialize a 401 UNAUTHORIZED error envelope."""
        super().__init__(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Missing or invalid X-API-Key header for protected endpoint.",
        )


class ForbiddenRoleError(AppError):
    """Raised when X-Role lacks pharmacist permission for transfer decisions."""

    def __init__(self, allowed_roles: list[str]) -> None:
        """Initialize a 403 FORBIDDEN error envelope."""
        super().__init__(
            status_code=status.HTTP_403_FORBIDDEN,
            code="FORBIDDEN",
            message=(
                "Transfer approval or rejection requires the 'pharmacist' role "
                "in the X-Role header."
            ),
            details={"allowed_roles": allowed_roles, "required_role": "pharmacist"},
        )


class ResourceNotFoundError(AppError):
    """Raised when a requested resource or API route does not exist."""

    def __init__(
        self,
        message: str = "Requested resource was not found.",
        details: dict[str, Any] | None = None,
    ) -> None:
        """Initialize a 404 RESOURCE_NOT_FOUND error envelope."""
        super().__init__(
            status_code=status.HTTP_404_NOT_FOUND,
            code="RESOURCE_NOT_FOUND",
            message=message,
            details=details,
        )

    @classmethod
    def api_endpoint_not_found(cls) -> Self:
        """Build a 404 error when an unmatched /api path reaches the SPA fallback."""
        return cls("Requested API endpoint was not found.")

    @classmethod
    def proposal_not_found(cls, proposal_id: str) -> Self:
        """Build a 404 error when a redistribution proposal ID does not exist."""
        return cls(f"Redistribution proposal '{proposal_id}' not found.")


class InvalidScenarioError(AppError):
    """Raised when a requested supply scenario is not loaded in memory."""

    def __init__(self, scenario: str) -> None:
        """Initialize a 404 INVALID_SCENARIO error envelope."""
        message = (
            "No uploaded CSV dataset is active yet. Upload inventory.csv first."
            if scenario == "uploaded"
            else f"Scenario '{scenario}' is not loaded."
        )
        super().__init__(
            status_code=status.HTTP_404_NOT_FOUND,
            code="INVALID_SCENARIO",
            message=message,
            details={"scenario": scenario},
        )


class InvalidQueryParamError(AppError):
    """Raised when a query or body parameter violates domain rules."""

    def __init__(
        self, message: str, details: dict[str, Any] | None = None
    ) -> None:
        """Initialize a 422 INVALID_QUERY_PARAM error envelope."""
        super().__init__(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="INVALID_QUERY_PARAM",
            message=message,
            details=details,
        )

    @classmethod
    def upload_scenario_only(cls) -> Self:
        """Build a 422 error when CSV upload targets a scenario other than uploaded."""
        return cls(
            "CSV uploads may only target the 'uploaded' scenario.",
            details={"allowed_scenarios": ["uploaded"]},
        )

    @classmethod
    def invalid_identifier(
        cls, field_name: str, value: str, allowed_values: Iterable[str]
    ) -> Self:
        """Build a 422 error for an invalid or unknown domain identifier."""
        return cls(
            f"Invalid or unknown {field_name} '{value}'.",
            details={f"allowed_{field_name}s": sorted(allowed_values)},
        )


class InvalidCsvFormatError(AppError):
    """Raised when uploaded CSV bytes, headers, or cells fail validation."""

    def __init__(
        self, message: str, details: dict[str, Any] | None = None
    ) -> None:
        """Initialize a 422 INVALID_CSV_FORMAT error envelope."""
        super().__init__(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="INVALID_CSV_FORMAT",
            message=message,
            details=details,
        )


class ProposalAlreadyDecidedError(AppError):
    """Raised when deciding a redistribution proposal already finalized or depleted."""

    def __init__(
        self,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        """Initialize a 409 PROPOSAL_ALREADY_DECIDED error envelope."""
        super().__init__(
            status_code=status.HTTP_409_CONFLICT,
            code="PROPOSAL_ALREADY_DECIDED",
            message=message,
            details=details,
        )

    @classmethod
    def already_decided(cls, proposal_id: str, current_status: str) -> Self:
        """Build a 409 error when attempting to re-decide a non-pending proposal."""
        return cls(
            message=f"Proposal '{proposal_id}' has already been {current_status}.",
            details={"current_status": current_status},
        )

    @classmethod
    def insufficient_source_stock(cls, batch_id: str, from_facility: str) -> Self:
        """Build a 409 error when donor batch inventory can no longer cover a transfer."""
        return cls(
            message=(
                f"Insufficient stock remaining in source batch '{batch_id}' "
                f"at {from_facility} to complete transfer."
            ),
        )
