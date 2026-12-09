"""Application exception hierarchy and FastAPI error envelope handlers."""

from __future__ import annotations

import logging
from typing import Any, Self

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.models.common import ApiErrorCode, ApiErrorEnvelope, ErrorDetail

logger = logging.getLogger("medsupply")


class AppError(Exception):
    """Domain error mapped directly to the API_CONTRACT.md error envelope."""

    status_code: int
    code: ApiErrorCode
    message: str
    details: dict[str, Any] | None

    def __init__(
        self,
        status_code: int,
        code: ApiErrorCode,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        """Initialize structured domain exception fields."""
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


class UnauthorizedError(AppError):
    """Raised when API shared-secret authentication fails."""

    def __init__(self) -> None:
        """Initialize a 401 UNAUTHORIZED error envelope."""
        super().__init__(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Missing or invalid API shared secret.",
        )


class ForbiddenRoleError(AppError):
    """Raised when a caller lacks pharmacist role privileges."""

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
    """Raised when deciding a redistribution proposal already finalized."""

    def __init__(self, proposal_id: str, current_status: str) -> None:
        """Initialize a 409 PROPOSAL_ALREADY_DECIDED error envelope."""
        super().__init__(
            status_code=status.HTTP_409_CONFLICT,
            code="PROPOSAL_ALREADY_DECIDED",
            message=(
                f"Redistribution proposal '{proposal_id}' has already been "
                f"{current_status}."
            ),
            details={"id": proposal_id, "status": current_status},
        )


def _envelope_response(
    status_code: int,
    code: ApiErrorCode,
    message: str,
    details: dict[str, Any] | None = None,
) -> JSONResponse:
    payload = ApiErrorEnvelope(
        error=ErrorDetail(code=code, message=message, details=details)
    )
    return JSONResponse(
        status_code=status_code,
        content=payload.model_dump(exclude_none=True),
    )


async def _handle_app_error(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, AppError)
    return _envelope_response(exc.status_code, exc.code, exc.message, exc.details)


async def _handle_validation_error(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    safe_errors = [
        {
            "field": ".".join(str(part) for part in err.get("loc", ())),
            "type": str(err.get("type", "validation_error")),
            "message": str(err.get("msg", "Invalid input.")),
        }
        for err in exc.errors()
    ]
    return _envelope_response(
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "INVALID_QUERY_PARAM",
        "Request validation failed.",
        {"errors": safe_errors},
    )


async def _handle_http_exception(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)
    is_not_found = exc.status_code == status.HTTP_404_NOT_FOUND
    code: ApiErrorCode = "RESOURCE_NOT_FOUND" if is_not_found else "INTERNAL_ERROR"
    safe_message = (
        "Requested resource was not found."
        if is_not_found
        else "Request could not be processed."
    )
    return _envelope_response(exc.status_code, code, safe_message)


async def _handle_rate_limit(_request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RateLimitExceeded)
    return _envelope_response(
        status.HTTP_429_TOO_MANY_REQUESTS,
        "RATE_LIMIT_EXCEEDED",
        f"Rate limit exceeded: {exc.detail}",
    )


async def _handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
    # Log exception type only to avoid exposing tracebacks or local frame values.
    logger.error("Unhandled internal server exception: %s", type(exc).__name__)
    return _envelope_response(
        status.HTTP_500_INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
        "An unexpected internal server error occurred.",
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Register global exception handlers conforming to API_CONTRACT.md."""
    app.add_exception_handler(AppError, _handle_app_error)
    app.add_exception_handler(RequestValidationError, _handle_validation_error)
    app.add_exception_handler(StarletteHTTPException, _handle_http_exception)
    app.add_exception_handler(RateLimitExceeded, _handle_rate_limit)
    app.add_exception_handler(Exception, _handle_unexpected_error)
