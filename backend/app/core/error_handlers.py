"""FastAPI exception handler registrations producing API_CONTRACT.md error envelopes."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.exceptions import AppError
from app.models.common import ApiErrorCode, ApiErrorEnvelope, ErrorDetail

logger = logging.getLogger("medsupply")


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
