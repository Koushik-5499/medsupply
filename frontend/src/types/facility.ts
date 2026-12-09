import type { FacilityType, ScenarioId } from './common';

export interface Facility {
  facility_id: string;
  name: string;
  facility_type: FacilityType;
  region: string;
  lat: number;
  lng: number;
  cold_chain: boolean;
  storage_capacity_units: number;
  total_stock_units: number;
  critical_alerts: number;
  distances_km: Record<string, number>;
  transit_hours: Record<string, number>;
}

export interface FacilitiesResponse {
  scenario: ScenarioId;
  as_of_date: string;
  count: number;
  facilities: Facility[];
}

export interface InventoryBatch {
  batch_id: string;
  quantity: number;
  expiry_date: string;
  days_to_expiry: number;
  received_date: string;
}

export interface InventoryItem {
  facility_id: string;
  facility_name: string;
  medicine_id: string;
  medicine_name: string;
  generic_name: string;
  category: string;
  unit: string;
  cold_chain_required: boolean;
  total_quantity: number;
  earliest_expiry_date: string | null;
  batches: InventoryBatch[];
}

export interface InventoryResponse {
  scenario: ScenarioId;
  as_of_date: string;
  count: number;
  items: InventoryItem[];
}

export interface UploadInventoryResponse {
  scenario: ScenarioId;
  filename: string;
  rows_processed: number;
  rows_accepted: number;
  rows_rejected: number;
  facilities_count: number;
  medicines_count: number;
  total_units: number;
  warnings: string[];
  uploaded_at: string;
}

export interface InventoryQueryParams {
  scenario?: ScenarioId;
  facility_id?: string;
  medicine_id?: string;
}
