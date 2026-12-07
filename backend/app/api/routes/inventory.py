from fastapi import APIRouter, Depends, File, Form, Query, UploadFile

from app.api.dependencies import get_repository
from app.core.security import verify_api_secret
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
    facility_id: str | None = Query(default=None),
    medicine_id: str | None = Query(default=None),
    repo: InMemorySupplyRepository = Depends(get_repository),
) -> InventoryResponse:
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
async def post_upload_inventory(
    file: UploadFile = File(...),
    scenario_name: ScenarioId = Form(default="uploaded"),
    repo: InMemorySupplyRepository = Depends(get_repository),
) -> UploadInventoryResponse:
    raw_bytes = await file.read()
    return upload_inventory_csv(
        repo=repo,
        raw_bytes=raw_bytes,
        filename=file.filename or "inventory.csv",
        scenario_name=scenario_name,
    )
