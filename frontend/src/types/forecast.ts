import type { ConsumptionTrend, RiskLevel, ScenarioId } from './common';

export interface ConsumptionPoint {
  date: string;
  units_consumed: number;
}

export interface ForecastItem {
  facility_id: string;
  facility_name: string;
  medicine_id: string;
  medicine_name: string;
  current_stock: number;
  avg_daily_consumption: number;
  recent_14d_avg: number;
  consumption_trend: ConsumptionTrend;
  days_to_stockout: number | null;
  predicted_stockout_date: string | null;
  risk_level: RiskLevel;
  confidence: number;
  history_days_used: number;
  projected_consumption_30d: number;
  history?: ConsumptionPoint[];
}

export type ForecastSummary = Record<RiskLevel, number>;

export interface ForecastResponse {
  scenario: ScenarioId;
  as_of_date: string;
  window_days: number;
  summary: ForecastSummary;
  forecasts: ForecastItem[];
}

export interface ForecastQueryParams {
  scenario?: ScenarioId;
  facility_id?: string;
  medicine_id?: string;
  risk_level?: RiskLevel;
  window_days?: 14 | 30 | 60;
  include_history?: boolean;
}
