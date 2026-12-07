/**
 * Canonical API contract types matching docs/API_CONTRACT.md (v1.0).
 * Shared identically by the mock fixture layer and live FastAPI HTTP calls.
 */

export type ScenarioId = 'challenge' | 'extended' | 'uploaded';

export type RiskLevel = 'critical' | 'high' | 'medium' | 'low';

export type FacilityType = 'clinic' | 'health_center' | 'hospital';

export type ConsumptionTrend = 'increasing' | 'stable' | 'decreasing';

export type ProposalStatus = 'pending' | 'approved' | 'rejected';

export type DecisionAction = 'approve' | 'reject';

export type ProcurementUrgency = 'immediate' | 'soon' | 'planned';

export type ExplainContextType =
  'forecast' | 'expiry' | 'redistribution' | 'procurement' | 'network';

export type ExplainSource = 'ai' | 'rules';

export type FactorImpact = 'positive' | 'negative' | 'neutral';

export type ApiErrorCode =
  | 'INVALID_SCENARIO'
  | 'INVALID_QUERY_PARAM'
  | 'RESOURCE_NOT_FOUND'
  | 'PROPOSAL_ALREADY_DECIDED'
  | 'INVALID_CSV_FORMAT'
  | 'RATE_LIMIT_EXCEEDED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NETWORK_ERROR'
  | 'INTERNAL_ERROR';

export interface ApiErrorEnvelope {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  as_of_date: string;
  active_scenario: ScenarioId;
  available_scenarios: ScenarioId[];
  data_mode: 'simulated';
  ai_provider: {
    configured: boolean;
    model: string | null;
    fallback_mode: 'rules';
  };
  timestamp: string;
}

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

export interface ConstraintCheck {
  id: string;
  label: string;
  detail: string;
  passed: boolean;
}

export interface DecisionAuditEntry {
  proposal_id: string;
  decision: DecisionAction;
  decided_by: string;
  decided_at: string;
  note?: string | null;
  from_facility: string;
  to_facility: string;
  medicine: string;
  quantity: number;
}

export interface RedistributionProposal {
  id: string;
  from_facility: string;
  from_facility_name: string;
  to_facility: string;
  to_facility_name: string;
  medicine: string;
  medicine_name: string;
  batch_id: string;
  quantity: number;
  distance_km: number;
  transit_hours: number;
  expiry_benefit: number;
  expiry_benefit_summary: string;
  cold_chain_required: boolean;
  cold_chain_verified: boolean;
  status: ProposalStatus;
  priority_score: number;
  reasons: string[];
  constraint_checks?: ConstraintCheck[];
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
}

export interface RedistributionSummary {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  total_units_proposed: number;
  total_expiry_units_saved: number;
}

export interface RedistributionResponse {
  scenario: ScenarioId;
  as_of_date: string;
  summary: RedistributionSummary;
  proposals: RedistributionProposal[];
  audit_log?: DecisionAuditEntry[];
}

export interface RedistributionDecisionRequest {
  decision: DecisionAction;
  decided_by?: string;
  note?: string;
}

export interface RedistributionDecisionResponse {
  id: string;
  status: Exclude<ProposalStatus, 'pending'>;
  decided_at: string;
  decided_by: string | null;
  note: string | null;
  inventory_updated: boolean;
  proposal: RedistributionProposal;
}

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

export interface ExplainRequest {
  scenario?: ScenarioId;
  context_type: ExplainContextType;
  entity_id?: string;
  facility_id?: string;
  medicine_id?: string;
  batch_id?: string;
  question?: string;
}

export interface AffectedFacility {
  facility_id: string;
  facility_name: string;
  role: string;
  impact: string;
}

export interface RecommendedAction {
  action_type: 'redistribution' | 'procurement' | 'expiry_mitigation' | 'monitoring';
  priority: 'immediate' | 'high' | 'medium';
  title: string;
  detail: string;
  reference_id?: string;
}

export interface ExplainFactor {
  label: string;
  value: string;
  impact: FactorImpact;
  weight: number;
  name?: string;
  direction?: 'up' | 'down' | 'neutral';
}

export interface ExplainResponse {
  summary: string;
  why_it_happens: string;
  affected_facilities: AffectedFacility[];
  recommended_actions: RecommendedAction[];
  confidence: number;
  factors: ExplainFactor[];
  source: ExplainSource;
  generated_at: string;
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

export interface InventoryQueryParams {
  scenario?: ScenarioId;
  facility_id?: string;
  medicine_id?: string;
}

export interface ForecastQueryParams {
  scenario?: ScenarioId;
  facility_id?: string;
  medicine_id?: string;
  risk_level?: RiskLevel;
  window_days?: 14 | 30 | 60;
  include_history?: boolean;
}

export interface ExpiryQueryParams {
  scenario?: ScenarioId;
  facility_id?: string;
  medicine_id?: string;
  horizon_days?: number;
}

export interface RedistributionQueryParams {
  scenario?: ScenarioId;
  status?: ProposalStatus;
  medicine_id?: string;
}

export interface ProcurementQueryParams {
  scenario?: ScenarioId;
  facility_id?: string;
  medicine_id?: string;
  urgency?: ProcurementUrgency;
}
