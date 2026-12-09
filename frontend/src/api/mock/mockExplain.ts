import type {
  AffectedFacility,
  ExplainRequest,
  ExplainResponse,
  ForecastItem,
  ProcurementRecommendation,
  RedistributionProposal,
  ScenarioDataset,
} from '../../types';

function buildProposalExplanation(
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
    factors: [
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
    ],
    source: 'rules',
    generated_at: now,
  };
}

function buildAffectedForForecast(
  targetForecast: ForecastItem,
  coverLabel: string,
  matchingProposal: RedistributionProposal | undefined
): AffectedFacility[] {
  const affected: AffectedFacility[] = [
    {
      facility_id: targetForecast.facility_id,
      facility_name: targetForecast.facility_name,
      role:
        targetForecast.risk_level === 'critical' || targetForecast.risk_level === 'high'
          ? 'shortage_risk'
          : 'monitored_facility',
      impact: `${targetForecast.current_stock} units on hand (${coverLabel}, ${targetForecast.risk_level} risk).`,
    },
  ];
  if (
    matchingProposal &&
    matchingProposal.from_facility !== targetForecast.facility_id
  ) {
    affected.push({
      facility_id: matchingProposal.from_facility,
      facility_name: matchingProposal.from_facility_name,
      role: 'surplus_donor',
      impact: matchingProposal.expiry_benefit_summary,
    });
  } else if (
    matchingProposal &&
    matchingProposal.to_facility !== targetForecast.facility_id
  ) {
    affected.push({
      facility_id: matchingProposal.to_facility,
      facility_name: matchingProposal.to_facility_name,
      role: 'shortage_recipient',
      impact: `Can absorb ${matchingProposal.quantity} surplus units within ${matchingProposal.transit_hours}h transit.`,
    });
  }
  return affected;
}

function buildActionsForForecast(
  targetForecast: ForecastItem,
  coverLabel: string,
  matchingProposal: RedistributionProposal | undefined,
  matchingProcurement: ProcurementRecommendation | undefined
): ExplainResponse['recommended_actions'] {
  const actions: ExplainResponse['recommended_actions'] = [];
  if (matchingProposal) {
    actions.push({
      action_type: 'redistribution',
      priority: 'immediate',
      title: `Review transfer ${matchingProposal.id}: ${matchingProposal.quantity} units (${matchingProposal.from_facility} → ${matchingProposal.to_facility})`,
      detail: `${matchingProposal.transit_hours}h road transit; rescues ${matchingProposal.expiry_benefit} expiring units.`,
      reference_id: matchingProposal.id,
    });
  }
  if (matchingProcurement) {
    actions.push({
      action_type: 'procurement',
      priority: matchingProcurement.urgency === 'immediate' ? 'immediate' : 'high',
      title: `Procure ${matchingProcurement.recommended_quantity} units of ${matchingProcurement.medicine_name}`,
      detail: `Reorder point ${matchingProcurement.reorder_point} units; order by ${matchingProcurement.order_by_date} (${matchingProcurement.lead_time_days}d lead time).`,
      reference_id: matchingProcurement.id,
    });
  }
  if (actions.length === 0) {
    actions.push({
      action_type: 'monitoring',
      priority: 'medium',
      title: `Continue routine FEFO monitoring for ${targetForecast.medicine_name}`,
      detail: `Current buffer (${coverLabel}) exceeds immediate lead-time requirements.`,
    });
  }
  return actions;
}

function buildPairForecastExplanation(
  dataset: ScenarioDataset,
  request: ExplainRequest,
  targetForecast: ForecastItem,
  expiryUnits: number,
  now: string
): ExplainResponse {
  const matchingProposal = dataset.redistribution.proposals.find(
    (p) =>
      (!request.facility_id ||
        p.to_facility === request.facility_id ||
        p.from_facility === request.facility_id) &&
      (!request.medicine_id || p.medicine === request.medicine_id)
  );
  const matchingProcurement = dataset.procurement.recommendations.find(
    (r) =>
      (!request.facility_id || r.facility_id === request.facility_id) &&
      (!request.medicine_id || r.medicine_id === request.medicine_id)
  );
  const matchingExpiry =
    dataset.expiry.batches.find(
      (b) =>
        (!request.medicine_id || b.medicine_id === request.medicine_id) &&
        (!request.facility_id || b.facility_id === request.facility_id)
    ) ?? dataset.expiry.batches.find((b) => b.medicine_id === request.medicine_id);

  const coverLabel =
    targetForecast.days_to_stockout !== null
      ? `${targetForecast.days_to_stockout} days`
      : 'unlimited cover';

  const depletionClause = targetForecast.predicted_stockout_date
    ? ` until projected depletion on ${targetForecast.predicted_stockout_date}`
    : '';
  const whyParts = [
    `${targetForecast.facility_name} currently stocks ${targetForecast.current_stock} units of ${targetForecast.medicine_name} against an average demand of ${targetForecast.avg_daily_consumption} units/day (${targetForecast.consumption_trend} trend, trailing 14d avg ${targetForecast.recent_14d_avg}/day), yielding ${coverLabel}${depletionClause}.`,
  ];
  if (matchingProposal) {
    const rescueClause =
      matchingProposal.expiry_benefit > 0
        ? `, rescuing ${matchingProposal.expiry_benefit} expiring units`
        : '';
    whyParts.push(
      `Meanwhile, ${matchingProposal.from_facility_name} has surplus capacity and can transfer ${matchingProposal.quantity} units in ${matchingProposal.transit_hours}h${rescueClause}.`
    );
  } else if (matchingExpiry) {
    whyParts.push(
      `Batch ${matchingExpiry.batch_id} at ${matchingExpiry.facility_name} has ${matchingExpiry.units_likely_to_expire} units likely to expire in ${matchingExpiry.days_to_expiry} days.`
    );
  }
  if (request.question && request.question.trim().length > 0) {
    whyParts.push(`Query context: "${request.question.trim()}".`);
  }

  const expiryFallbackImpact = expiryUnits > 0 ? 'negative' : 'positive';

  return {
    summary: `${targetForecast.facility_name} holds ${targetForecast.current_stock} units of ${targetForecast.medicine_name} (${coverLabel} at ${targetForecast.avg_daily_consumption}/day, ${targetForecast.risk_level} risk).`,
    why_it_happens: whyParts.join(' '),
    affected_facilities: buildAffectedForForecast(
      targetForecast,
      coverLabel,
      matchingProposal
    ),
    recommended_actions: buildActionsForForecast(
      targetForecast,
      coverLabel,
      matchingProposal,
      matchingProcurement
    ),
    confidence: targetForecast.confidence,
    factors: [
      {
        label: 'Days to Stockout',
        value: `${coverLabel} (${targetForecast.risk_level})`,
        impact:
          targetForecast.risk_level === 'critical' ||
          targetForecast.risk_level === 'high'
            ? 'negative'
            : 'positive',
        weight: 0.42,
      },
      {
        label: 'Demand Velocity & Trend',
        value: `${targetForecast.avg_daily_consumption}/day (${targetForecast.consumption_trend})`,
        impact:
          targetForecast.consumption_trend === 'increasing' ? 'negative' : 'neutral',
        weight: 0.33,
      },
      {
        label: matchingProposal ? 'Redistribution Offset' : 'Network Expiry Exposure',
        value: matchingProposal
          ? `${matchingProposal.quantity} units transferable in ${matchingProposal.transit_hours}h`
          : `${expiryUnits} units at 30d expiry risk`,
        impact: matchingProposal ? 'positive' : expiryFallbackImpact,
        weight: 0.25,
      },
    ],
    source: 'rules',
    generated_at: now,
  };
}

function buildNetworkExplanation(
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
    factors: [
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
    ],
    source: 'rules',
    generated_at: now,
  };
}

export function buildMockExplanation(
  dataset: ScenarioDataset,
  request: ExplainRequest
): ExplainResponse {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (request.context_type === 'redistribution' && request.entity_id) {
    const proposal = dataset.redistribution.proposals.find(
      (p) => p.id === request.entity_id
    );
    if (proposal) {
      return buildProposalExplanation(proposal, now);
    }
  }

  const targetForecast =
    dataset.forecast.forecasts.find(
      (f) =>
        (!request.facility_id || f.facility_id === request.facility_id) &&
        (!request.medicine_id || f.medicine_id === request.medicine_id)
    ) ?? dataset.forecast.forecasts[0];

  const criticalCount = dataset.forecast.summary.critical;
  const expiryUnits = dataset.expiry.summary.total_units_likely_to_expire;

  if (targetForecast) {
    return buildPairForecastExplanation(
      dataset,
      request,
      targetForecast,
      expiryUnits,
      now
    );
  }
  return buildNetworkExplanation(dataset, criticalCount, expiryUnits, now);
}
