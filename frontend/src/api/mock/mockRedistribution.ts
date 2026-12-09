import type {
  InventoryItem,
  RedistributionDecisionRequest,
  RedistributionDecisionResponse,
  RedistributionProposal,
  ScenarioDataset,
  ScenarioId,
} from '../../types';
import {
  MockApiError,
  addDays,
  riskFromDays,
  summarizeExpiry,
  summarizeForecasts,
  summarizeProposals,
} from './mockHelpers';

function transferBatchUnits(
  dataset: ScenarioDataset,
  proposal: RedistributionProposal,
  sourceItem: InventoryItem,
  targetItem: InventoryItem
): void {
  const batchIndex = sourceItem.batches.findIndex(
    (b) => b.batch_id === proposal.batch_id
  );
  if (batchIndex < 0) return;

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

function syncAffectedForecasts(
  dataset: ScenarioDataset,
  proposal: RedistributionProposal,
  sourceStock: number,
  targetStock: number
): void {
  for (const fc of dataset.forecast.forecasts) {
    if (fc.medicine_id !== proposal.medicine) continue;
    if (fc.facility_id === proposal.from_facility) {
      fc.current_stock = sourceStock;
    } else if (fc.facility_id === proposal.to_facility) {
      fc.current_stock = targetStock;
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
  dataset.forecast.summary = summarizeForecasts(dataset.forecast.forecasts);
}

function syncAffectedFacilities(
  dataset: ScenarioDataset,
  proposal: RedistributionProposal
): void {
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
}

function syncDonorExpiryProjections(
  dataset: ScenarioDataset,
  proposal: RedistributionProposal
): void {
  const expIdx = dataset.expiry.batches.findIndex(
    (b) =>
      b.facility_id === proposal.from_facility &&
      b.medicine_id === proposal.medicine &&
      b.batch_id === proposal.batch_id
  );
  if (expIdx < 0) return;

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
  dataset.expiry.summary = summarizeExpiry(dataset.expiry.batches);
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

  transferBatchUnits(dataset, proposal, sourceItem, targetItem);
  syncAffectedForecasts(
    dataset,
    proposal,
    sourceItem.total_quantity,
    targetItem.total_quantity
  );
  syncAffectedFacilities(dataset, proposal);
  syncDonorExpiryProjections(dataset, proposal);
}

function findProposalInStore(
  store: Partial<Record<ScenarioId, ScenarioDataset>>,
  id: string,
  scenario?: ScenarioId
): { dataset: ScenarioDataset; proposal: RedistributionProposal } {
  const candidateScenarios: ScenarioId[] = scenario
    ? [scenario]
    : (['challenge', 'extended', 'uploaded'] as ScenarioId[]).filter((s) =>
        Boolean(store[s])
      );

  for (const sid of candidateScenarios) {
    const ds = store[sid];
    const found = ds?.redistribution.proposals.find((p) => p.id === id);
    if (ds && found) {
      return { dataset: ds, proposal: found };
    }
  }

  throw new MockApiError(404, {
    error: {
      code: 'RESOURCE_NOT_FOUND',
      message: `Redistribution proposal '${id}' was not found.`,
      details: { id },
    },
  });
}

function assertValidDecisionAction(decision: unknown): void {
  if (decision !== 'approve' && decision !== 'reject') {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_QUERY_PARAM',
        message: "Decision must be either 'approve' or 'reject'.",
        details: { decision },
      },
    });
  }
}

export function decideRedistributionInStore(
  store: Partial<Record<ScenarioId, ScenarioDataset>>,
  id: string,
  body: RedistributionDecisionRequest,
  scenario?: ScenarioId
): RedistributionDecisionResponse {
  assertValidDecisionAction(body.decision);

  const { dataset: targetDataset, proposal } = findProposalInStore(store, id, scenario);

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
