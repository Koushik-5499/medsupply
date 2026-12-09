import type { DecisionAction, ProposalStatus, ScenarioId } from './common';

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

export interface RedistributionQueryParams {
  scenario?: ScenarioId;
  status?: ProposalStatus;
  medicine_id?: string;
}
