import hmac
import re
from typing import Awaitable, Callable, Literal

from fastapi import Header, Request, Response, status
from slowapi import Limiter
from slowapi.util import get_remote_address
from slowapi.wrappers import LimitGroup
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import Settings
from app.core.exceptions import AppError

UserRole = Literal["viewer", "pharmacist"]
_ALLOWED_ROLES: frozenset[str] = frozenset({"viewer", "pharmacist"})

limiter = Limiter(key_func=get_remote_address, default_limits=["100/minute"])

_RATE_LIMITS: dict[str, str] = {
    "default": "100/minute",
    "explain": "12/minute",
    "upload": "6/minute",
}

_SENSITIVE_HEADER_VALUE = re.compile(r"^[A-Za-z0-9._~+/=-]{1,256}$")


def explain_rate_limit() -> str:
    """Dynamic rate-limit string for /api/explain read from active Settings."""
    return _RATE_LIMITS["explain"]


def upload_rate_limit() -> str:
    """Dynamic rate-limit string for /api/upload/inventory read from active Settings."""
    return _RATE_LIMITS["upload"]


def configure_limiter(settings: Settings) -> Limiter:
    """Configure global and per-route slowapi limits and reset in-memory counters."""
    _RATE_LIMITS["default"] = settings.rate_limit
    _RATE_LIMITS["explain"] = settings.explain_rate_limit
    _RATE_LIMITS["upload"] = settings.upload_rate_limit
    limiter.reset()
    limiter._default_limits = [  # noqa: SLF001 - refresh configured default limit cleanly per app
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
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Missing or invalid API shared secret.",
        )


async def require_pharmacist_role(
    x_role: str | None = Header(default=None, alias="X-Role"),
) -> UserRole:
    """
    Enforce simple RBAC via the X-Role header (`viewer` / `pharmacist`).
    Only `pharmacist` is authorised to approve or reject transfers.
    """
    normalized = (x_role or "").strip().lower()
    if normalized not in _ALLOWED_ROLES or normalized != "pharmacist":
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
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Permissions-Policy"] = (
            "geolocation=(), microphone=(), camera=()"
        )
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
            )
        return response
