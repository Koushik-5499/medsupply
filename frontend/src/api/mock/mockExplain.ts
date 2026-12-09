import type {
  AffectedFacility,
  ExplainFactor,
  ExplainRequest,
  ExplainResponse,
  ExpiryRiskBatch,
  ForecastItem,
  ProcurementRecommendation,
  RedistributionProposal,
  ScenarioDataset,
} from '../../types';
import {
  buildNetworkExplanation,
  buildProposalExplanation,
} from './mockExplainBuilders';

interface PairExplainContext {
  readonly targetForecast: ForecastItem;
  readonly matchingProposal?: RedistributionProposal;
  readonly matchingProcurement?: ProcurementRecommendation;
  readonly matchingExpiry?: ExpiryRiskBatch;
  readonly coverLabel: string;
}

function findPairContext(
  dataset: ScenarioDataset,
  request: ExplainRequest,
  targetForecast: ForecastItem
): PairExplainContext {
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

  return {
    targetForecast,
    matchingProposal,
    matchingProcurement,
    matchingExpiry,
    coverLabel,
  };
}

function buildAffectedForForecast(context: PairExplainContext): AffectedFacility[] {
  const { targetForecast, coverLabel, matchingProposal } = context;
  const isAtRisk =
    targetForecast.risk_level === 'critical' || targetForecast.risk_level === 'high';
  const affected: AffectedFacility[] = [
    {
      facility_id: targetForecast.facility_id,
      facility_name: targetForecast.facility_name,
      role: isAtRisk ? 'shortage_risk' : 'monitored_facility',
      impact: `${targetForecast.current_stock} units on hand (${coverLabel}, ${targetForecast.risk_level} risk).`,
    },
  ];
  if (!matchingProposal) return affected;

  if (matchingProposal.from_facility !== targetForecast.facility_id) {
    affected.push({
      facility_id: matchingProposal.from_facility,
      facility_name: matchingProposal.from_facility_name,
      role: 'surplus_donor',
      impact: matchingProposal.expiry_benefit_summary,
    });
  } else if (matchingProposal.to_facility !== targetForecast.facility_id) {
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
  context: PairExplainContext
): ExplainResponse['recommended_actions'] {
  const { targetForecast, coverLabel, matchingProposal, matchingProcurement } = context;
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

function buildForecastWhyText(
  context: PairExplainContext,
  request: ExplainRequest
): string {
  const { targetForecast, coverLabel, matchingProposal, matchingExpiry } = context;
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
  const trimmedQuestion = request.question?.trim();
  if (trimmedQuestion) {
    whyParts.push(`Query context: "${trimmedQuestion}".`);
  }
  return whyParts.join(' ');
}

function buildPairFactors(
  context: PairExplainContext,
  expiryUnits: number
): ExplainFactor[] {
  const { targetForecast, coverLabel, matchingProposal } = context;
  const isRisky =
    targetForecast.risk_level === 'critical' || targetForecast.risk_level === 'high';
  const expiryFallbackImpact = expiryUnits > 0 ? 'negative' : 'positive';
  return [
    {
      label: 'Days to Stockout',
      value: `${coverLabel} (${targetForecast.risk_level})`,
      impact: isRisky ? 'negative' : 'positive',
      weight: 0.42,
    },
    {
      label: 'Demand Velocity & Trend',
      value: `${targetForecast.avg_daily_consumption}/day (${targetForecast.consumption_trend})`,
      impact: targetForecast.consumption_trend === 'increasing' ? 'negative' : 'neutral',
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
  ];
}

function buildPairForecastExplanation(args: {
  dataset: ScenarioDataset;
  request: ExplainRequest;
  targetForecast: ForecastItem;
  expiryUnits: number;
  now: string;
}): ExplainResponse {
  const context = findPairContext(args.dataset, args.request, args.targetForecast);
  const { targetForecast, coverLabel } = context;
  return {
    summary: `${targetForecast.facility_name} holds ${targetForecast.current_stock} units of ${targetForecast.medicine_name} (${coverLabel} at ${targetForecast.avg_daily_consumption}/day, ${targetForecast.risk_level} risk).`,
    why_it_happens: buildForecastWhyText(context, args.request),
    affected_facilities: buildAffectedForForecast(context),
    recommended_actions: buildActionsForForecast(context),
    confidence: targetForecast.confidence,
    factors: buildPairFactors(context, args.expiryUnits),
    source: 'rules',
    generated_at: args.now,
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
    ) ?? dataset.forecast.forecasts.at(0);

  const criticalCount = dataset.forecast.summary.critical;
  const expiryUnits = dataset.expiry.summary.total_units_likely_to_expire;

  if (targetForecast) {
    return buildPairForecastExplanation({
      dataset,
      request,
      targetForecast,
      expiryUnits,
      now,
    });
  }
  return buildNetworkExplanation(dataset, criticalCount, expiryUnits, now);
}
