import type { ScenarioId } from './common';
import type { FacilitiesResponse, InventoryResponse } from './facility';
import type { ForecastResponse } from './forecast';
import type { ExpiryResponse } from './expiry';
import type { RedistributionResponse } from './redistribution';
import type { ProcurementResponse } from './procurement';

export interface ScenarioDataset {
  scenario: ScenarioId;
  as_of_date: string;
  facilities: FacilitiesResponse;
  inventory: InventoryResponse;
  forecast: ForecastResponse;
  expiry: ExpiryResponse;
  redistribution: RedistributionResponse;
  procurement: ProcurementResponse;
}
