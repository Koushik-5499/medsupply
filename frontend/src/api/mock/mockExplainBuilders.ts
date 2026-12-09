import type {
  ExplainFactor,
  ExplainResponse,
  RedistributionProposal,
  ScenarioDataset,
} from '../../types';

function buildProposalFactors(proposal: RedistributionProposal): ExplainFactor[] {
  return [
    {
      label: 'Expiry Rescue',
      value: `${proposal.expiry_benefit} units saved`,
      impact: proposal.expiry_benefit > 0 ? 'positive' : 'neutral',
      weight: 0.4,
    },
    {
      label: 'Transit Time',
      value: `${proposal.transit_hours}h (${proposal.distance_km} km)`,
      impact: 'positive',
      weight: 0.3,
    },
    {
      label: 'Cold-Chain Safety',
      value: proposal.cold_chain_required ? '2-8C verified' : 'Ambient compatible',
      impact: 'positive',
      weight: 0.3,
    },
  ];
}

export function buildProposalExplanation(
  proposal: RedistributionProposal,
  now: string
): ExplainResponse {
  return {
    summary: `Transferring ${proposal.quantity} units of ${proposal.medicine_name} from ${proposal.from_facility_name} to ${proposal.to_facility_name} prevents critical shortage while saving ${proposal.expiry_benefit} expiring units.`,
    why_it_happens: proposal.reasons.join(' '),
    affected_facilities: [
      {
        facility_id: proposal.to_facility,
        facility_name: proposal.to_facility_name,
        role: 'shortage_recipient',
        impact: `Receives ${proposal.quantity} units within ${proposal.transit_hours}h transit.`,
      },
      {
        facility_id: proposal.from_facility,
        facility_name: proposal.from_facility_name,
        role: 'surplus_donor',
        impact: proposal.expiry_benefit_summary,
      },
    ],
    recommended_actions: [
      {
        action_type: 'redistribution',
        priority: 'immediate',
        title: `Approve transfer ${proposal.id} (${proposal.quantity} units)`,
        detail: `Dispatch batch ${proposal.batch_id} via ${proposal.transit_hours}h road transport (${proposal.distance_km} km).`,
        reference_id: proposal.id,
      },
    ],
    confidence: 0.91,
    factors: buildProposalFactors(proposal),
    source: 'rules',
    generated_at: now,
  };
}

function buildNetworkFactors(
  dataset: ScenarioDataset,
  criticalCount: number,
  expiryUnits: number
): ExplainFactor[] {
  return [
    {
      label: 'Critical Stockout Alerts',
      value: `${criticalCount} facility-medicine pairs`,
      impact: criticalCount > 0 ? 'negative' : 'positive',
      weight: 0.45,
    },
    {
      label: 'Expiry Wastage Exposure',
      value: `${expiryUnits} units within ${dataset.expiry.horizon_days}d`,
      impact: expiryUnits > 0 ? 'negative' : 'positive',
      weight: 0.35,
    },
    {
      label: 'Redistribution Coverage',
      value: `${dataset.redistribution.summary.total} actionable transfers`,
      impact: 'positive',
      weight: 0.2,
    },
  ];
}

export function buildNetworkExplanation(
  dataset: ScenarioDataset,
  criticalCount: number,
  expiryUnits: number,
  now: string
): ExplainResponse {
  return {
    summary: `Network monitors ${dataset.facilities.count} facilities with ${criticalCount} critical alerts and ${expiryUnits} units at expiry risk.`,
    why_it_happens:
      'Uneven demand velocity leaves peripheral clinics depleted while central hubs accumulate short-dated stock.',
    affected_facilities: dataset.facilities.facilities.slice(0, 3).map((fac) => ({
      facility_id: fac.facility_id,
      facility_name: fac.name,
      role: fac.critical_alerts > 0 ? 'shortage_risk' : 'network_hub',
      impact: `${fac.total_stock_units} total units on hand (${fac.critical_alerts} critical alerts).`,
    })),
    recommended_actions: [
      {
        action_type: 'redistribution',
        priority: 'immediate',
        title: `Review ${dataset.redistribution.summary.pending} pending transfer proposals`,
        detail: `Rescues up to ${dataset.redistribution.summary.total_expiry_units_saved} expiring units while stabilizing high-risk clinics.`,
      },
      {
        action_type: 'procurement',
        priority: 'high',
        title: `Process ${dataset.procurement.summary.immediate_orders} immediate supplier orders`,
        detail: 'Covers lead-time gaps across depleted facilities.',
      },
    ],
    confidence: 0.87,
    factors: buildNetworkFactors(dataset, criticalCount, expiryUnits),
    source: 'rules',
    generated_at: now,
  };
}
