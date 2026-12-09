"""MedSupply FastAPI application factory, router wiring, and SPA hosting."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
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
from app.core.error_handlers import register_exception_handlers
from app.core.exceptions import ResourceNotFoundError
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


def _configure_middleware(app: FastAPI, settings: Settings) -> None:
    """Attach rate limiting, security headers, and explicit CORS middleware."""
    # Starlette executes middleware in reverse add order (CORS -> Security -> SlowAPI).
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


def _include_api_routers(app: FastAPI) -> None:
    """Mount all versioned REST API routers under the /api prefix."""
    for module in (
        health,
        facilities,
        inventory,
        forecast,
        expiry,
        redistribution,
        procurement,
        explain,
    ):
        app.include_router(module.router, prefix="/api")


def _resolve_spa_file(resolved_root: Path, index_file: Path, full_path: str) -> Path:
    if full_path == "api" or full_path.startswith("api/"):
        raise ResourceNotFoundError.api_endpoint_not_found()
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
    app.state.limiter = configure_limiter(settings)

    register_exception_handlers(app)
    _configure_middleware(app, settings)
    _include_api_routers(app)

    dist_dir = settings.resolved_frontend_dist_dir
    if dist_dir is not None:
        _mount_spa_frontend(app, dist_dir)
    return app


app = create_app()
