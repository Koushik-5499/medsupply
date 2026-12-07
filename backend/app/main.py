from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi.middleware import SlowAPIMiddleware

from app.api.routes import (
    expiry,
    explain,
    facilities,
    forecast,
    health,
    inventory,
    procurement,
    redistribution,
)
from app.core.config import Settings, get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.core.security import SecurityHeadersMiddleware, configure_limiter
from app.data.repository import InMemorySupplyRepository


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings: Settings = app.state.settings
    logger = configure_logging(
        level=settings.log_level,
        secrets_to_redact=(
            settings.gemini_api_key.get_secret_value(),
            settings.api_shared_secret.get_secret_value(),
        ),
    )
    logger.info(
        "MedSupply backend initialized (scenarios=%s, default=%s)",
        app.state.repo.available_scenarios(),
        app.state.repo.active_scenario,
    )
    yield


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    """Create and configure the MedSupply FastAPI application instance."""
    settings = custom_settings or get_settings()

    app = FastAPI(
        title="MedSupply — Predict · Plan · Prevent API",
        version=settings.app_version,
        description=(
            "Simulated supply-chain intelligence API for last-mile medicine "
            "stockout prediction, expiry tracking, redistribution, and procurement."
        ),
        lifespan=_lifespan,
    )

    app.state.settings = settings
    app.state.repo = InMemorySupplyRepository(
        sample_data_dir=settings.sample_data_dir,
        default_scenario=settings.default_scenario,
        max_upload_bytes=settings.max_upload_bytes,
        max_upload_rows=settings.max_upload_rows,
    )

    limiter = configure_limiter(settings)
    app.state.limiter = limiter

    register_exception_handlers(app)

    # Order matters in Starlette (last added runs outermost):
    # CORSMiddleware -> SecurityHeadersMiddleware -> SlowAPIMiddleware.
    app.add_middleware(SlowAPIMiddleware)
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.parsed_allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=[
            "Content-Type",
            "X-API-Key",
            "X-API-Secret",
            "X-Role",
            "Authorization",
        ],
    )

    app.include_router(health.router, prefix="/api")
    app.include_router(facilities.router, prefix="/api")
    app.include_router(inventory.router, prefix="/api")
    app.include_router(forecast.router, prefix="/api")
    app.include_router(expiry.router, prefix="/api")
    app.include_router(redistribution.router, prefix="/api")
    app.include_router(procurement.router, prefix="/api")
    app.include_router(explain.router, prefix="/api")

    return app


app = create_app()

