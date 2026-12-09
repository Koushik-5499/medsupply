"""Inventory listing and CSV upload HTTP routes."""

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile

from app.api.dependencies import IdentifierQuery, get_app_settings, get_repository
from app.core.config import Settings
from app.core.security import limiter, upload_rate_limit, verify_api_secret
from app.data.repository import InMemorySupplyRepository
from app.models.common import ScenarioId
from app.models.inventory import InventoryResponse, UploadInventoryResponse
from app.services.inventory_service import list_inventory, upload_inventory_csv

router = APIRouter(tags=["Inventory"], dependencies=[Depends(verify_api_secret)])


@router.get(
    "/inventory",
    response_model=InventoryResponse,
    summary="List per-facility, per-medicine inventory with FEFO-sorted batches",
)
async def get_inventory(
    scenario: ScenarioId | None = Query(default=None),
    facility_id: IdentifierQuery = None,
    medicine_id: IdentifierQuery = None,
    repo: InMemorySupplyRepository = Depends(get_repository),
) -> InventoryResponse:
    """Return facility-medicine inventory items sorted with FEFO batch ordering."""
    return list_inventory(
        repo=repo,
        scenario=scenario,
        facility_id=facility_id,
        medicine_id=medicine_id,
    )


@router.post(
    "/upload/inventory",
    response_model=UploadInventoryResponse,
    summary="Upload and validate a simulated inventory.csv dataset",
)
@limiter.limit(upload_rate_limit)
async def post_upload_inventory(
    request: Request,
    file: UploadFile = File(...),
    scenario_name: Literal["uploaded"] = Form(default="uploaded"),
    repo: InMemorySupplyRepository = Depends(get_repository),
    settings: Settings = Depends(get_app_settings),
) -> UploadInventoryResponse:
    """Validate and ingest an uploaded CSV inventory dataset into the uploaded scenario."""
    # Bounded read prevents reading oversized streams completely into memory.
    raw_bytes = await file.read(settings.max_upload_bytes + 1)
    return upload_inventory_csv(
        repo=repo,
        raw_bytes=raw_bytes,
        filename=file.filename or "inventory.csv",
        scenario_name=scenario_name,
        content_type=file.content_type,
    )

