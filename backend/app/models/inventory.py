"""Inventory matrix, batch record, and CSV upload summary contracts."""

from app.models.common import ContractModel, ScenarioId


class InventoryBatch(ContractModel):
    """Single inventory lot with expiry horizon metadata."""

    batch_id: str
    quantity: int
    expiry_date: str
    days_to_expiry: int
    received_date: str


class InventoryItem(ContractModel):
    """Aggregated stock and FEFO batches for one facility-medicine pair."""

    facility_id: str
    facility_name: str
    medicine_id: str
    medicine_name: str
    generic_name: str
    category: str
    unit: str
    cold_chain_required: bool
    total_quantity: int
    earliest_expiry_date: str | None = None
    batches: list[InventoryBatch]


class InventoryResponse(ContractModel):
    """Response payload listing facility-medicine inventory items."""

    scenario: ScenarioId
    as_of_date: str
    count: int
    items: list[InventoryItem]


class UploadInventoryResponse(ContractModel):
    """Summary returned after validating and ingesting an uploaded CSV dataset."""

    scenario: ScenarioId
    filename: str
    rows_processed: int
    rows_accepted: int
    rows_rejected: int
    facilities_count: int
    medicines_count: int
    total_units: int
    warnings: list[str]
    uploaded_at: str
