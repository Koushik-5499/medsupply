import type { ExplainContextType, ExplainSource, FactorImpact, ScenarioId } from './common';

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
