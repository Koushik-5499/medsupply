import type { RiskLevel, ScenarioId } from './common';

export interface ExpiryRiskBatch {
  batch_id: string;
  facility_id: string;
  facility_name: string;
  medicine_id: string;
  medicine_name: string;
  quantity: number;
  expiry_date: string;
  days_to_expiry: number;
  avg_daily_consumption: number;
  projected_usage_before_expiry: number;
  units_likely_to_expire: number;
  risk_level: RiskLevel;
  estimated_wastage_value_usd: number;
  suggested_action: string;
}

export interface ExpirySummary {
  at_risk_batches: number;
  total_units_likely_to_expire: number;
  estimated_wastage_value_usd: number;
}

export interface ExpiryResponse {
  scenario: ScenarioId;
  as_of_date: string;
  horizon_days: number;
  summary: ExpirySummary;
  batches: ExpiryRiskBatch[];
}

export interface ExpiryQueryParams {
  scenario?: ScenarioId;
  facility_id?: string;
  medicine_id?: string;
  horizon_days?: number;
}
