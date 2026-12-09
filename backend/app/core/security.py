"""Authentication, RBAC verification, rate limiting, and security header middleware."""

import hmac
import logging
from collections.abc import Awaitable, Callable
from typing import Literal

from fastapi import Header, Request, Response
from slowapi import Limiter
from slowapi.util import get_remote_address
from slowapi.wrappers import LimitGroup
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import Settings
from app.core.exceptions import ForbiddenRoleError, UnauthorizedError

UserRole = Literal["viewer", "pharmacist"]
_ALLOWED_ROLES: frozenset[str] = frozenset({"viewer", "pharmacist"})
_security_logger = logging.getLogger("medsupply.security")

_SPA_HTML_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: https://*.tile.openstreetmap.org; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)

limiter = Limiter(key_func=get_remote_address, default_limits=["100/minute"])

_RATE_LIMITS: dict[str, str] = {
    "default": "100/minute",
    "explain": "12/minute",
    "upload": "6/minute",
    "decision": "30/minute",
}


def explain_rate_limit() -> str:
    """Return dynamic rate-limit string for /api/explain from active Settings."""
    return _RATE_LIMITS["explain"]


def upload_rate_limit() -> str:
    """Return dynamic rate-limit string for /api/upload/inventory from active Settings."""
    return _RATE_LIMITS["upload"]


def decision_rate_limit() -> str:
    """Return dynamic rate-limit string for /api/redistribution/*/decision."""
    return _RATE_LIMITS["decision"]


def configure_limiter(settings: Settings) -> Limiter:
    """Configure global and per-route slowapi limits and reset counters."""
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


def _extract_candidate_secret(
    x_api_key: str | None,
    x_api_secret: str | None,
    authorization: str | None,
) -> str:
    bearer_prefix = "bearer "
    bearer_token = (
        authorization[len(bearer_prefix) :].strip()
        if authorization and authorization.lower().startswith(bearer_prefix)
        else None
    )
    return (x_api_key or x_api_secret or bearer_token or "").strip()


async def verify_api_secret(
    request: Request,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    x_api_secret: str | None = Header(default=None, alias="X-API-Secret"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> None:
    """Enforce constant-time shared-secret check when API_SHARED_SECRET is set."""
    settings: Settings = request.app.state.settings
    if not settings.has_shared_secret:
        return

    expected = settings.api_shared_secret.get_secret_value().strip()
    candidate = _extract_candidate_secret(x_api_key, x_api_secret, authorization)

    if not candidate or not hmac.compare_digest(candidate, expected):
        _security_logger.warning(
            "Rejected unauthenticated API request (path=%s, client=%s)",
            request.url.path,
            get_remote_address(request),
        )
        raise UnauthorizedError()


async def require_pharmacist_role(
    request: Request,
    x_role: str | None = Header(default=None, alias="X-Role"),
) -> UserRole:
    """Enforce RBAC via X-Role header; only 'pharmacist' may alter transfers."""
    normalized = (x_role or "").strip().lower()
    if normalized != "pharmacist":
        _security_logger.warning(
            "Forbidden transfer decision attempt (path=%s, role=%s, client=%s)",
            request.url.path,
            normalized or "missing",
            get_remote_address(request),
        )
        raise ForbiddenRoleError(sorted(_ALLOWED_ROLES))
    return "pharmacist"


def _apply_route_csp_headers(response: Response, path: str) -> None:
    if path.startswith("/api"):
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; frame-ancestors 'none'; "
            "base-uri 'none'; form-action 'none'"
        )
        return
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if path.startswith("/assets/"):
        response.headers.setdefault(
            "Cache-Control", "public, max-age=31536000, immutable"
        )
        return
    is_html = "text/html" in response.headers.get("content-type", "")
    if is_html and path not in {"/docs", "/redoc"}:
        response.headers.setdefault("Cache-Control", "no-cache")
        response.headers.setdefault("Content-Security-Policy", _SPA_HTML_CSP)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach defensive HTTP security headers including strict API/SPA CSP."""

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        """Attach defensive HSTS, COOP, CSP, and framing security headers."""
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
        _apply_route_csp_headers(response, request.url.path)
        return response
