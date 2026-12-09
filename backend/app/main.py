from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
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
from app.core.exceptions import AppError, register_exception_handlers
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

    dist_dir = settings.resolved_frontend_dist_dir
    if dist_dir is not None:
        _mount_spa_frontend(app, dist_dir)

    return app


def _resolve_spa_file(resolved_root: Path, index_file: Path, full_path: str) -> Path:
    if full_path == "api" or full_path.startswith("api/"):
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="RESOURCE_NOT_FOUND",
            message="Requested API endpoint was not found.",
        )
    if full_path:
        candidate = (resolved_root / full_path).resolve()
        if candidate.is_relative_to(resolved_root) and candidate.is_file():
            return candidate
    return index_file


def _mount_spa_frontend(app: FastAPI, dist_dir: Path) -> None:
    """Serve built Vite SPA assets and client-side routes for single-origin hosting."""
    resolved_root = dist_dir.resolve()
    assets_dir = resolved_root / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="spa-assets")

    index_file = resolved_root / "index.html"

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str) -> FileResponse:
        return FileResponse(_resolve_spa_file(resolved_root, index_file, full_path))


app = create_app()

