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
