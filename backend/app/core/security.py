import hmac
from typing import Awaitable, Callable

from fastapi import Header, Request, Response, status
from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import Settings
from app.core.exceptions import AppError


def create_limiter(rate_limit: str) -> Limiter:
    """Create slowapi rate limiter configured with default rate."""
    return Limiter(key_func=get_remote_address, default_limits=[rate_limit])


async def verify_api_secret(
    request: Request,
    x_api_secret: str | None = Header(default=None, alias="X-API-Secret"),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> None:
    """
    Enforce shared-secret auth when API_SHARED_SECRET is configured.
    Skipped automatically when API_SHARED_SECRET is unset for local development.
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
    candidate = x_api_secret or x_api_key or bearer_token or ""

    if not candidate or not hmac.compare_digest(candidate, expected):
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Missing or invalid API shared secret.",
        )


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach baseline defensive HTTP security headers to all responses."""

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response
