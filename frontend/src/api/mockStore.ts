import challengeFixture from './fixtures/challenge.json';
import extendedFixture from './fixtures/extended.json';
import type {
  ApiErrorEnvelope,
  ExplainRequest,
  ExplainResponse,
  ExpiryQueryParams,
  ExpiryResponse,
  FacilitiesResponse,
  ForecastQueryParams,
  ForecastResponse,
  HealthResponse,
  InventoryQueryParams,
  InventoryResponse,
  ProcurementQueryParams,
  ProcurementResponse,
  RedistributionDecisionRequest,
  RedistributionDecisionResponse,
  RedistributionProposal,
  RedistributionQueryParams,
  RedistributionResponse,
  RiskLevel,
  ScenarioDataset,
  ScenarioId,
  UploadInventoryResponse,
} from '../types';

export class MockApiError extends Error {
  public readonly status: number;
  public readonly envelope: ApiErrorEnvelope;

  constructor(status: number, envelope: ApiErrorEnvelope) {
    super(envelope.error.message);
    this.name = 'MockApiError';
    this.status = status;
    this.envelope = envelope;
  }
}

function cloneDataset(dataset: ScenarioDataset): ScenarioDataset {
  return JSON.parse(JSON.stringify(dataset)) as ScenarioDataset;
}

const BASE_FIXTURES: Record<'challenge' | 'extended', ScenarioDataset> = {
  challenge: challengeFixture as unknown as ScenarioDataset,
  extended: extendedFixture as unknown as ScenarioDataset,
};

let activeScenario: ScenarioId = 'challenge';
let store: Partial<Record<ScenarioId, ScenarioDataset>> = {
  challenge: cloneDataset(BASE_FIXTURES.challenge),
  extended: cloneDataset(BASE_FIXTURES.extended),
};

export function resetMockStore(): void {
  activeScenario = 'challenge';
  store = {
    challenge: cloneDataset(BASE_FIXTURES.challenge),
    extended: cloneDataset(BASE_FIXTURES.extended),
  };
}

function getScenarioDataset(scenario?: ScenarioId): ScenarioDataset {
  const target = scenario ?? activeScenario;
  const dataset = store[target];
  if (!dataset) {
    throw new MockApiError(404, {
      error: {
        code: 'INVALID_SCENARIO',
        message:
          target === 'uploaded'
            ? 'No uploaded CSV dataset is active yet. Upload inventory.csv first.'
            : `Unknown scenario '${target}'.`,
        details: { scenario: target },
      },
    });
  }
  return dataset;
}

function summarizeProposals(proposals: RedistributionProposal[]) {
  return {
    total: proposals.length,
    pending: proposals.filter((p) => p.status === 'pending').length,
    approved: proposals.filter((p) => p.status === 'approved').length,
    rejected: proposals.filter((p) => p.status === 'rejected').length,
    total_units_proposed: proposals.reduce((sum, p) => sum + p.quantity, 0),
    total_expiry_units_saved: proposals.reduce(
      (sum, p) => sum + (p.status !== 'rejected' ? p.expiry_benefit : 0),
      0
    ),
  };
}

function riskFromDays(days: number | null): RiskLevel {
  if (days === null) return 'low';
  if (days <= 7.0) return 'critical';
  if (days <= 14.0) return 'high';
  if (days <= 30.0) return 'medium';
  return 'low';
}

function diffDays(laterIso: string, earlierIso: string): number {
  const msPerDay = 86_400_000;
  const a = Date.parse(`${laterIso}T00:00:00Z`);
  const b = Date.parse(`${earlierIso}T00:00:00Z`);
  return Math.round((a - b) / msPerDay);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function mockGetHealth(): HealthResponse {
  const available: ScenarioId[] = ['challenge', 'extended'];
  if (store.uploaded) {
    available.push('uploaded');
  }
  const current = getScenarioDataset(activeScenario);
  return {
    status: 'ok',
    service: 'medsupply-api',
    version: '1.0.0',
    as_of_date: current.as_of_date,
    active_scenario: activeScenario,
    available_scenarios: available,
    data_mode: 'simulated',
    ai_provider: {
      configured: false,
      model: null,
      fallback_mode: 'rules',
    },
    timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}

export function mockGetFacilities(scenario?: ScenarioId): FacilitiesResponse {
  return cloneDataset(getScenarioDataset(scenario)).facilities;
}

export function mockGetInventory(params?: InventoryQueryParams): InventoryResponse {
  const dataset = cloneDataset(getScenarioDataset(params?.scenario));
  let items = dataset.inventory.items;
  if (params?.facility_id) {
    items = items.filter((item) => item.facility_id === params.facility_id);
  }
  if (params?.medicine_id) {
    items = items.filter((item) => item.medicine_id === params.medicine_id);
  }
  return {
    ...dataset.inventory,
    count: items.length,
    items,
  };
}

export function mockGetForecast(params?: ForecastQueryParams): ForecastResponse {
  const dataset = cloneDataset(getScenarioDataset(params?.scenario));
  let forecasts = dataset.forecast.forecasts;

  if (params?.facility_id) {
    forecasts = forecasts.filter((f) => f.facility_id === params.facility_id);
  }
  if (params?.medicine_id) {
    forecasts = forecasts.filter((f) => f.medicine_id === params.medicine_id);
  }
  if (params?.risk_level) {
    forecasts = forecasts.filter((f) => f.risk_level === params.risk_level);
  }
  if (!params?.include_history) {
    forecasts = forecasts.map(({ history: _ignored, ...rest }) => rest);
  }

  return {
    ...dataset.forecast,
    window_days: params?.window_days ?? dataset.forecast.window_days,
    summary: {
      critical: forecasts.filter((f) => f.risk_level === 'critical').length,
      high: forecasts.filter((f) => f.risk_level === 'high').length,
      medium: forecasts.filter((f) => f.risk_level === 'medium').length,
      low: forecasts.filter((f) => f.risk_level === 'low').length,
    },
    forecasts,
  };
}

export function mockGetExpiry(params?: ExpiryQueryParams): ExpiryResponse {
  const dataset = cloneDataset(getScenarioDataset(params?.scenario));
  const horizon = params?.horizon_days ?? dataset.expiry.horizon_days;
  let batches = dataset.expiry.batches.filter((b) => b.days_to_expiry <= horizon);

  if (params?.facility_id) {
    batches = batches.filter((b) => b.facility_id === params.facility_id);
  }
  if (params?.medicine_id) {
    batches = batches.filter((b) => b.medicine_id === params.medicine_id);
  }

  return {
    ...dataset.expiry,
    horizon_days: horizon,
    summary: {
      at_risk_batches: batches.length,
      total_units_likely_to_expire: batches.reduce(
        (sum, b) => sum + b.units_likely_to_expire,
        0
      ),
      estimated_wastage_value_usd: Number(
        batches.reduce((sum, b) => sum + b.estimated_wastage_value_usd, 0).toFixed(2)
      ),
    },
    batches,
  };
}

export function mockGetRedistribution(
  params?: RedistributionQueryParams
): RedistributionResponse {
  const dataset = cloneDataset(getScenarioDataset(params?.scenario));
  let proposals = dataset.redistribution.proposals;
  if (params?.status) {
    proposals = proposals.filter((p) => p.status === params.status);
  }
  if (params?.medicine_id) {
    proposals = proposals.filter((p) => p.medicine === params.medicine_id);
  }
  return {
    ...dataset.redistribution,
    summary: summarizeProposals(dataset.redistribution.proposals),
    proposals,
  };
}

function applyApprovedTransfer(
  dataset: ScenarioDataset,
  proposal: RedistributionProposal
): void {
  const sourceItem = dataset.inventory.items.find(
    (item) =>
      item.facility_id === proposal.from_facility &&
      item.medicine_id === proposal.medicine
  );
  const targetItem = dataset.inventory.items.find(
    (item) =>
      item.facility_id === proposal.to_facility &&
      item.medicine_id === proposal.medicine
  );

  if (!sourceItem || !targetItem) {
    return;
  }

  const batchIndex = sourceItem.batches.findIndex(
    (b) => b.batch_id === proposal.batch_id
  );
  if (batchIndex >= 0) {
    const srcBatch = sourceItem.batches[batchIndex];
    const moved = Math.min(proposal.quantity, srcBatch.quantity);
    srcBatch.quantity -= moved;
    sourceItem.total_quantity = Math.max(0, sourceItem.total_quantity - moved);
    if (srcBatch.quantity === 0) {
      sourceItem.batches.splice(batchIndex, 1);
    }

    targetItem.batches.push({
      batch_id: `${srcBatch.batch_id}-T`,
      quantity: moved,
      expiry_date: srcBatch.expiry_date,
      days_to_expiry: srcBatch.days_to_expiry,
      received_date: dataset.as_of_date,
    });
    targetItem.batches.sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
    targetItem.total_quantity += moved;
    targetItem.earliest_expiry_date = targetItem.batches[0]?.expiry_date ?? null;
  }

  // Update forecast cover for affected facilities
  for (const fc of dataset.forecast.forecasts) {
    if (fc.medicine_id !== proposal.medicine) continue;
    if (fc.facility_id === proposal.from_facility) {
      fc.current_stock = sourceItem.total_quantity;
    } else if (fc.facility_id === proposal.to_facility) {
      fc.current_stock = targetItem.total_quantity;
    } else {
      continue;
    }
    if (fc.avg_daily_consumption > 0) {
      fc.days_to_stockout = Number(
        (fc.current_stock / fc.avg_daily_consumption).toFixed(1)
      );
      fc.predicted_stockout_date = addDays(
        dataset.as_of_date,
        Math.floor(fc.current_stock / fc.avg_daily_consumption)
      );
      fc.risk_level = riskFromDays(fc.days_to_stockout);
    }
  }

  // Recompute forecast summary after transfer
  dataset.forecast.summary = {
    critical: dataset.forecast.forecasts.filter((f) => f.risk_level === 'critical')
      .length,
    high: dataset.forecast.forecasts.filter((f) => f.risk_level === 'high').length,
    medium: dataset.forecast.forecasts.filter((f) => f.risk_level === 'medium').length,
    low: dataset.forecast.forecasts.filter((f) => f.risk_level === 'low').length,
  };

  // Sync facility total stock and critical alert counts
  for (const fac of dataset.facilities.facilities) {
    if (
      fac.facility_id !== proposal.from_facility &&
      fac.facility_id !== proposal.to_facility
    ) {
      continue;
    }
    fac.total_stock_units = dataset.inventory.items
      .filter((item) => item.facility_id === fac.facility_id)
      .reduce((sum, item) => sum + item.total_quantity, 0);
    fac.critical_alerts = dataset.forecast.forecasts.filter(
      (fc) => fc.facility_id === fac.facility_id && fc.risk_level === 'critical'
    ).length;
  }

  // Update donor batch expiry projections after transferring units out
  const expIdx = dataset.expiry.batches.findIndex(
    (b) =>
      b.facility_id === proposal.from_facility &&
      b.medicine_id === proposal.medicine &&
      b.batch_id === proposal.batch_id
  );
  if (expIdx >= 0) {
    const expBatch = dataset.expiry.batches[expIdx];
    const remainingQty = Math.max(0, expBatch.quantity - proposal.quantity);
    if (remainingQty === 0) {
      dataset.expiry.batches.splice(expIdx, 1);
    } else {
      const unitCost =
        expBatch.units_likely_to_expire > 0
          ? expBatch.estimated_wastage_value_usd / expBatch.units_likely_to_expire
          : 0;
      expBatch.quantity = remainingQty;
      expBatch.units_likely_to_expire = Math.max(
        0,
        remainingQty - expBatch.projected_usage_before_expiry
      );
      expBatch.estimated_wastage_value_usd = Number(
        (expBatch.units_likely_to_expire * unitCost).toFixed(2)
      );
    }
    dataset.expiry.summary = {
      at_risk_batches: dataset.expiry.batches.length,
      total_units_likely_to_expire: dataset.expiry.batches.reduce(
        (sum, b) => sum + b.units_likely_to_expire,
        0
      ),
      estimated_wastage_value_usd: Number(
        dataset.expiry.batches
          .reduce((sum, b) => sum + b.estimated_wastage_value_usd, 0)
          .toFixed(2)
      ),
    };
  }
}

export function mockDecideRedistribution(
  id: string,
  body: RedistributionDecisionRequest,
  scenario?: ScenarioId
): RedistributionDecisionResponse {
  if (body.decision !== 'approve' && body.decision !== 'reject') {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_QUERY_PARAM',
        message: "Decision must be either 'approve' or 'reject'.",
        details: { decision: body.decision },
      },
    });
  }

  // Locate proposal in specified scenario or search available scenarios
  const candidateScenarios: ScenarioId[] = scenario
    ? [scenario]
    : (['challenge', 'extended', 'uploaded'] as ScenarioId[]).filter((s) =>
        Boolean(store[s])
      );

  let targetDataset: ScenarioDataset | undefined;
  let proposal: RedistributionProposal | undefined;

  for (const sid of candidateScenarios) {
    const ds = store[sid];
    const found = ds?.redistribution.proposals.find((p) => p.id === id);
    if (ds && found) {
      targetDataset = ds;
      proposal = found;
      break;
    }
  }

  if (!targetDataset || !proposal) {
    throw new MockApiError(404, {
      error: {
        code: 'RESOURCE_NOT_FOUND',
        message: `Redistribution proposal '${id}' was not found.`,
        details: { id },
      },
    });
  }

  if (proposal.status !== 'pending') {
    throw new MockApiError(409, {
      error: {
        code: 'PROPOSAL_ALREADY_DECIDED',
        message: `Redistribution proposal '${id}' is already ${proposal.status}.`,
        details: { id, status: proposal.status },
      },
    });
  }

  const nextStatus = body.decision === 'approve' ? 'approved' : 'rejected';
  const decidedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  proposal.status = nextStatus;
  proposal.decided_at = decidedAt;
  proposal.decision_note = body.note ?? null;

  if (nextStatus === 'approved') {
    applyApprovedTransfer(targetDataset, proposal);
  }
  targetDataset.redistribution.summary = summarizeProposals(
    targetDataset.redistribution.proposals
  );

  return {
    id: proposal.id,
    status: nextStatus,
    decided_at: decidedAt,
    decided_by: body.decided_by ?? null,
    note: body.note ?? null,
    inventory_updated: nextStatus === 'approved',
    proposal: JSON.parse(JSON.stringify(proposal)) as RedistributionProposal,
  };
}

export function mockGetProcurement(
  params?: ProcurementQueryParams
): ProcurementResponse {
  const dataset = cloneDataset(getScenarioDataset(params?.scenario));
  let recs = dataset.procurement.recommendations;
  if (params?.facility_id) {
    recs = recs.filter((r) => r.facility_id === params.facility_id);
  }
  if (params?.medicine_id) {
    recs = recs.filter((r) => r.medicine_id === params.medicine_id);
  }
  if (params?.urgency) {
    recs = recs.filter((r) => r.urgency === params.urgency);
  }

  return {
    ...dataset.procurement,
    summary: {
      total_recommendations: recs.length,
      immediate_orders: recs.filter((r) => r.urgency === 'immediate').length,
      total_recommended_units: recs.reduce((sum, r) => sum + r.recommended_quantity, 0),
      estimated_total_cost_usd: Number(
        recs.reduce((sum, r) => sum + r.estimated_cost_usd, 0).toFixed(2)
      ),
    },
    recommendations: recs,
  };
}

export function mockExplain(request: ExplainRequest): ExplainResponse {
  const dataset = getScenarioDataset(request.scenario);
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  if (request.context_type === 'redistribution' && request.entity_id) {
    const proposal = dataset.redistribution.proposals.find(
      (p) => p.id === request.entity_id
    );
    if (proposal) {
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
            value: proposal.cold_chain_required
              ? '2-8C verified'
              : 'Ambient compatible',
            impact: 'positive',
            weight: 0.3,
          },
        ],
        source: 'rules',
        generated_at: now,
      };
    }
  }

  // Contextual forecast / facility+medicine / network synthesis from active scenario
  const targetForecast =
    dataset.forecast.forecasts.find(
      (f) =>
        (!request.facility_id || f.facility_id === request.facility_id) &&
        (!request.medicine_id || f.medicine_id === request.medicine_id)
    ) ?? dataset.forecast.forecasts[0];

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

  const criticalCount = dataset.forecast.summary.critical;
  const expiryUnits = dataset.expiry.summary.total_units_likely_to_expire;

  if (targetForecast) {
    const coverLabel =
      targetForecast.days_to_stockout !== null
        ? `${targetForecast.days_to_stockout} days`
        : 'unlimited cover';

    const whyParts = [
      `${targetForecast.facility_name} currently stocks ${targetForecast.current_stock} units of ${targetForecast.medicine_name} against an average demand of ${targetForecast.avg_daily_consumption} units/day (${targetForecast.consumption_trend} trend, trailing 14d avg ${targetForecast.recent_14d_avg}/day), yielding ${coverLabel}${targetForecast.predicted_stockout_date ? ` until projected depletion on ${targetForecast.predicted_stockout_date}` : ''}.`,
    ];
    if (matchingProposal) {
      whyParts.push(
        `Meanwhile, ${matchingProposal.from_facility_name} has surplus capacity and can transfer ${matchingProposal.quantity} units in ${matchingProposal.transit_hours}h${matchingProposal.expiry_benefit > 0 ? `, rescuing ${matchingProposal.expiry_benefit} expiring units` : ''}.`
      );
    } else if (matchingExpiry) {
      whyParts.push(
        `Batch ${matchingExpiry.batch_id} at ${matchingExpiry.facility_name} has ${matchingExpiry.units_likely_to_expire} units likely to expire in ${matchingExpiry.days_to_expiry} days.`
      );
    }
    if (request.question && request.question.trim().length > 0) {
      whyParts.push(`Query context: "${request.question.trim()}".`);
    }

    const affected = [
      {
        facility_id: targetForecast.facility_id,
        facility_name: targetForecast.facility_name,
        role:
          targetForecast.risk_level === 'critical' ||
          targetForecast.risk_level === 'high'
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

    return {
      summary: `${targetForecast.facility_name} holds ${targetForecast.current_stock} units of ${targetForecast.medicine_name} (${coverLabel} at ${targetForecast.avg_daily_consumption}/day, ${targetForecast.risk_level} risk).`,
      why_it_happens: whyParts.join(' '),
      affected_facilities: affected,
      recommended_actions: actions,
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
          impact: matchingProposal
            ? 'positive'
            : expiryUnits > 0
              ? 'negative'
              : 'positive',
          weight: 0.25,
        },
      ],
      source: 'rules',
      generated_at: now,
    };
  }

  return {
    summary: `Network monitors ${dataset.facilities.count} facilities with ${criticalCount} critical alerts and ${expiryUnits} units at expiry risk.`,
    why_it_happens: `Uneven demand velocity leaves peripheral clinics depleted while central hubs accumulate short-dated stock.`,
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
        detail: `Covers lead-time gaps across depleted facilities.`,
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

export async function mockUploadInventory(
  file: File,
  scenarioName: ScenarioId = 'uploaded'
): Promise<UploadInventoryResponse> {
  const text = await file.text();
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_CSV_FORMAT',
        message:
          'Uploaded CSV must contain a header row and at least one inventory record.',
        details: { missing_columns: [], row_errors: [] },
      },
    });
  }

  const headers = lines[0].split(',').map((h) => h.trim());
  const required = [
    'facility_id',
    'medicine_id',
    'batch_id',
    'quantity',
    'expiry_date',
  ];
  const missing = required.filter((col) => !headers.includes(col));

  if (missing.length > 0) {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_CSV_FORMAT',
        message: `Uploaded CSV is missing required column(s): ${missing.join(', ')}.`,
        details: { missing_columns: missing, row_errors: [] },
      },
    });
  }

  const allBaseFacilities = [
    ...BASE_FIXTURES.challenge.facilities.facilities,
    ...BASE_FIXTURES.extended.facilities.facilities,
  ];
  const allBaseItems = [
    ...BASE_FIXTURES.challenge.inventory.items,
    ...BASE_FIXTURES.extended.inventory.items,
  ];
  const allBaseForecasts = [
    ...BASE_FIXTURES.challenge.forecast.forecasts,
    ...BASE_FIXTURES.extended.forecast.forecasts,
  ];

  const base = cloneDataset(BASE_FIXTURES.challenge);
  const facIndex = Object.fromEntries(allBaseFacilities.map((f) => [f.facility_id, f]));
  const itemMeta = new Map(allBaseItems.map((item) => [item.medicine_id, item]));
  const forecastMeta = new Map(
    allBaseForecasts.map((fc) => [`${fc.facility_id}::${fc.medicine_id}`, fc])
  );

  const grouped = new Map<string, (typeof base.inventory.items)[number]>();
  const warnings: string[] = [];
  let totalUnits = 0;
  let accepted = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const row = Object.fromEntries(headers.map((h, idx) => [h, cols[idx] ?? '']));
    const qty = Number(row.quantity);

    if (!row.facility_id || !row.medicine_id || !row.batch_id) {
      throw new MockApiError(422, {
        error: {
          code: 'INVALID_CSV_FORMAT',
          message: `Missing required identifier at row ${i + 1}.`,
          details: { row: i + 1 },
        },
      });
    }

    if (!Number.isInteger(qty) || qty < 0) {
      throw new MockApiError(422, {
        error: {
          code: 'INVALID_CSV_FORMAT',
          message: `Invalid quantity '${row.quantity}' at row ${i + 1}. Expected a non-negative integer.`,
          details: { row: i + 1, column: 'quantity' },
        },
      });
    }

    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(row.expiry_date)
      ? new Date(`${row.expiry_date}T00:00:00Z`)
      : null;
    if (
      !parsedDate ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== row.expiry_date
    ) {
      throw new MockApiError(422, {
        error: {
          code: 'INVALID_CSV_FORMAT',
          message: `Invalid expiry_date '${row.expiry_date}' at row ${i + 1}. Expected valid YYYY-MM-DD.`,
          details: { row: i + 1, column: 'expiry_date' },
        },
      });
    }

    const key = `${row.facility_id}::${row.medicine_id}`;
    const facName = facIndex[row.facility_id]?.name ?? row.facility_id;
    const medMeta = itemMeta.get(row.medicine_id);
    if (!facIndex[row.facility_id] || !medMeta) {
      warnings.push(
        `Row ${i + 1}: using fallback metadata for ${row.facility_id}/${row.medicine_id}.`
      );
    }

    if (!grouped.has(key)) {
      grouped.set(key, {
        facility_id: row.facility_id,
        facility_name: facName,
        medicine_id: row.medicine_id,
        medicine_name: medMeta?.medicine_name ?? row.medicine_id,
        generic_name: medMeta?.generic_name ?? row.medicine_id,
        category: medMeta?.category ?? 'Essential Medicine',
        unit: medMeta?.unit ?? 'units',
        cold_chain_required: medMeta?.cold_chain_required ?? false,
        total_quantity: 0,
        earliest_expiry_date: null,
        batches: [],
      });
    }

    const entry = grouped.get(key)!;
    entry.batches.push({
      batch_id: row.batch_id,
      quantity: qty,
      expiry_date: row.expiry_date,
      days_to_expiry: diffDays(row.expiry_date, base.as_of_date),
      received_date: row.received_date || base.as_of_date,
    });
    entry.batches.sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
    entry.total_quantity += qty;
    entry.earliest_expiry_date = entry.batches[0]?.expiry_date ?? null;
    totalUnits += qty;
    accepted += 1;
  }

  const uploadedItems = Array.from(grouped.values());
  const uploadedForecasts = uploadedItems.map((item) => {
    const prev = forecastMeta.get(`${item.facility_id}::${item.medicine_id}`);
    const avgDaily = prev?.avg_daily_consumption ?? 1.5;
    const daysToStockout =
      item.total_quantity <= 0
        ? 0
        : avgDaily > 0
          ? Number((item.total_quantity / avgDaily).toFixed(1))
          : null;
    return {
      facility_id: item.facility_id,
      facility_name: item.facility_name,
      medicine_id: item.medicine_id,
      medicine_name: item.medicine_name,
      current_stock: item.total_quantity,
      avg_daily_consumption: avgDaily,
      recent_14d_avg: prev?.recent_14d_avg ?? avgDaily,
      consumption_trend: prev?.consumption_trend ?? ('stable' as const),
      days_to_stockout: daysToStockout,
      predicted_stockout_date:
        daysToStockout !== null
          ? addDays(base.as_of_date, Math.floor(daysToStockout))
          : null,
      risk_level: riskFromDays(daysToStockout),
      confidence: prev?.confidence ?? 0.85,
      history_days_used: prev?.history_days_used ?? 60,
      projected_consumption_30d: Math.ceil(avgDaily * 30),
    };
  });

  const uniqueFacilities = Array.from(new Set(uploadedItems.map((x) => x.facility_id)));
  const uploadedFacilities = uniqueFacilities.map((fid, idx) => {
    const known = facIndex[fid];
    const facItems = uploadedItems.filter((item) => item.facility_id === fid);
    const facCritical = uploadedForecasts.filter(
      (fc) => fc.facility_id === fid && fc.risk_level === 'critical'
    ).length;
    return known
      ? {
          ...known,
          total_stock_units: facItems.reduce((s, x) => s + x.total_quantity, 0),
          critical_alerts: facCritical,
        }
      : {
          facility_id: fid,
          name: fid,
          facility_type: 'clinic' as const,
          region: 'Uploaded Network',
          lat: 12.95 + idx * 0.12,
          lng: 77.55 + idx * 0.14,
          cold_chain: false,
          storage_capacity_units: 1000,
          total_stock_units: facItems.reduce((s, x) => s + x.total_quantity, 0),
          critical_alerts: facCritical,
          distances_km: {},
          transit_hours: {},
        };
  });

  base.scenario = scenarioName;
  base.facilities = {
    scenario: scenarioName,
    as_of_date: base.as_of_date,
    count: uploadedFacilities.length,
    facilities: uploadedFacilities,
  };
  base.inventory = {
    scenario: scenarioName,
    as_of_date: base.as_of_date,
    count: uploadedItems.length,
    items: uploadedItems,
  };
  base.forecast = {
    scenario: scenarioName,
    as_of_date: base.as_of_date,
    window_days: 60,
    summary: {
      critical: uploadedForecasts.filter((f) => f.risk_level === 'critical').length,
      high: uploadedForecasts.filter((f) => f.risk_level === 'high').length,
      medium: uploadedForecasts.filter((f) => f.risk_level === 'medium').length,
      low: uploadedForecasts.filter((f) => f.risk_level === 'low').length,
    },
    forecasts: uploadedForecasts,
  };
  store[scenarioName] = base;
  activeScenario = scenarioName;

  const uniqueMedicines = new Set(uploadedItems.map((x) => x.medicine_id));

  return {
    scenario: scenarioName,
    filename: file.name,
    rows_processed: lines.length - 1,
    rows_accepted: accepted,
    rows_rejected: 0,
    facilities_count: uniqueFacilities.length,
    medicines_count: uniqueMedicines.size,
    total_units: totalUnits,
    warnings,
    uploaded_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}
