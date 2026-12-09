import logging
from typing import Any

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
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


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


def register_exception_handlers(app: FastAPI) -> None:
    """Register global exception handlers conforming to API_CONTRACT.md."""

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return _envelope_response(
            exc.status_code, exc.code, exc.message, exc.details
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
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

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code: ApiErrorCode = (
            "RESOURCE_NOT_FOUND"
            if exc.status_code == status.HTTP_404_NOT_FOUND
            else "INTERNAL_ERROR"
        )
        safe_message = (
            "Requested resource was not found."
            if exc.status_code == status.HTTP_404_NOT_FOUND
            else "Request could not be processed."
        )
        return _envelope_response(exc.status_code, code, safe_message)

    @app.exception_handler(RateLimitExceeded)
    async def handle_rate_limit(
        _request: Request, exc: RateLimitExceeded
    ) -> JSONResponse:
        return _envelope_response(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "RATE_LIMIT_EXCEEDED",
            f"Rate limit exceeded: {exc.detail}",
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(
        _request: Request, exc: Exception
    ) -> JSONResponse:
        # Log exception type only to avoid exposing tracebacks or local frame values.
        logger.error("Unhandled internal server exception: %s", type(exc).__name__)
        return _envelope_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "An unexpected internal server error occurred.",
        )

