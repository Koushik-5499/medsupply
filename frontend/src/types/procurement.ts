import type { ProcurementUrgency, ScenarioId } from './common';

export interface ProcurementRecommendation {
  id: string;
  facility_id: string;
  facility_name: string;
  medicine_id: string;
  medicine_name: string;
  current_stock: number;
  effective_stock_after_transfers: number;
  avg_daily_consumption: number;
  reorder_point: number;
  recommended_quantity: number;
  order_by_date: string;
  lead_time_days: number;
  safety_stock_days: number;
  target_cover_days: number;
  urgency: ProcurementUrgency;
  urgent?: boolean;
  estimated_cost_usd: number;
  notes: string;
}

export interface SkippedProcurement {
  facility_id: string;
  facility_name: string;
  medicine_id: string;
  medicine_name: string;
  current_stock: number;
  incoming_transfer_units: number;
  reorder_point: number;
  reason: string;
}

export interface ProcurementSummary {
  total_recommendations: number;
  immediate_orders: number;
  total_recommended_units: number;
  estimated_total_cost_usd: number;
  skipped_due_to_transfers?: number;
}

export interface ProcurementResponse {
  scenario: ScenarioId;
  as_of_date: string;
  summary: ProcurementSummary;
  recommendations: ProcurementRecommendation[];
  skipped_recommendations?: SkippedProcurement[];
}

export interface ProcurementQueryParams {
  scenario?: ScenarioId;
  facility_id?: string;
  medicine_id?: string;
  urgency?: ProcurementUrgency;
}
