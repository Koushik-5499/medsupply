import hmac
import logging
from collections.abc import Awaitable, Callable
from typing import Literal

from fastapi import Header, Request, Response, status
from slowapi import Limiter
from slowapi.util import get_remote_address
from slowapi.wrappers import LimitGroup
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import Settings
from app.core.exceptions import AppError

UserRole = Literal["viewer", "pharmacist"]
_ALLOWED_ROLES: frozenset[str] = frozenset({"viewer", "pharmacist"})
_security_logger = logging.getLogger("medsupply.security")

limiter = Limiter(key_func=get_remote_address, default_limits=["100/minute"])

_RATE_LIMITS: dict[str, str] = {
    "default": "100/minute",
    "explain": "12/minute",
    "upload": "6/minute",
    "decision": "30/minute",
}


def explain_rate_limit() -> str:
    """Dynamic rate-limit string for /api/explain read from active Settings."""
    return _RATE_LIMITS["explain"]


def upload_rate_limit() -> str:
    """Dynamic rate-limit string for /api/upload/inventory read from active Settings."""
    return _RATE_LIMITS["upload"]


def decision_rate_limit() -> str:
    """Dynamic rate-limit string for /api/redistribution/*/decision."""
    return _RATE_LIMITS["decision"]


def configure_limiter(settings: Settings) -> Limiter:
    """Configure global and per-route slowapi limits and reset in-memory counters."""
    _RATE_LIMITS["default"] = settings.rate_limit
    _RATE_LIMITS["explain"] = settings.explain_rate_limit
    _RATE_LIMITS["upload"] = settings.upload_rate_limit
    _RATE_LIMITS["decision"] = settings.decision_rate_limit
    limiter.reset()
    limiter._default_limits = [
        LimitGroup(
            settings.rate_limit,
            get_remote_address,
            None,
            False,
            None,
            None,
            None,
            1,
            False,
        )
    ]
    return limiter


async def verify_api_secret(
    request: Request,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    x_api_secret: str | None = Header(default=None, alias="X-API-Secret"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> None:
    """
    Enforce constant-time shared-secret verification when API_SHARED_SECRET is set.
    Accepts `X-API-Key` (preferred), `X-API-Secret`, or `Authorization: Bearer ...`.
    """
    settings: Settings = request.app.state.settings
    if not settings.has_shared_secret:
        return

    expected = settings.api_shared_secret.get_secret_value().strip()
    bearer_token = (
        authorization[7:].strip()
        if authorization and authorization.lower().startswith("bearer ")
        else None
    )
    candidate = (x_api_key or x_api_secret or bearer_token or "").strip()

    if not candidate or not hmac.compare_digest(candidate, expected):
        _security_logger.warning(
            "Rejected unauthenticated API request (path=%s, client=%s)",
            request.url.path,
            get_remote_address(request),
        )
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Missing or invalid API shared secret.",
        )


async def require_pharmacist_role(
    request: Request,
    x_role: str | None = Header(default=None, alias="X-Role"),
) -> UserRole:
    """
    Enforce simple RBAC via the X-Role header (`viewer` / `pharmacist`).
    Only `pharmacist` is authorised to approve or reject transfers.
    """
    normalized = (x_role or "").strip().lower()
    if normalized not in _ALLOWED_ROLES or normalized != "pharmacist":
        _security_logger.warning(
            "Forbidden transfer decision attempt (path=%s, role=%s, client=%s)",
            request.url.path,
            normalized or "missing",
            get_remote_address(request),
        )
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="FORBIDDEN",
            message=(
                "Transfer approval or rejection requires the 'pharmacist' role "
                "in the X-Role header."
            ),
            details={"allowed_roles": sorted(_ALLOWED_ROLES), "required_role": "pharmacist"},
        )
    return "pharmacist"


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach defensive HTTP security headers including strict API CSP."""

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        """Attach defensive HSTS, COOP, CSP, and framing security headers to responses."""
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Strict-Transport-Security"] = (
            "max-age=63072000; includeSubDomains; preload"
        )
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["X-Permitted-Cross-Domain-Policies"] = "none"
        response.headers["Permissions-Policy"] = (
            "geolocation=(), microphone=(), camera=()"
        )
        if request.url.path.startswith("/api"):
            response.headers["Referrer-Policy"] = "no-referrer"
            response.headers["Cache-Control"] = "no-store"
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
            )
        elif request.url.path.startswith("/assets/"):
            response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
            response.headers.setdefault(
                "Cache-Control", "public, max-age=31536000, immutable"
            )
        else:
            response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
            if (
                "text/html" in response.headers.get("content-type", "")
                and request.url.path not in {"/docs", "/redoc"}
            ):
                response.headers.setdefault("Cache-Control", "no-cache")
                response.headers.setdefault(
                    "Content-Security-Policy",
                    (
                        "default-src 'self'; "
                        "script-src 'self'; "
                        "style-src 'self' 'unsafe-inline'; "
                        "img-src 'self' data: https://*.tile.openstreetmap.org; "
                        "font-src 'self' data:; "
                        "connect-src 'self'; "
                        "frame-ancestors 'none'; "
                        "base-uri 'self'; "
                        "form-action 'self'"
                    ),
                )
        return response
