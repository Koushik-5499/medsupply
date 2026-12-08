import challengeFixture from '../fixtures/challenge.json';
import extendedFixture from '../fixtures/extended.json';
import type {
  ApiErrorEnvelope,
  ExpiryRiskBatch,
  ExpirySummary,
  ForecastItem,
  ForecastSummary,
  RedistributionProposal,
  RedistributionSummary,
  RiskLevel,
  ScenarioDataset,
  ScenarioId,
} from '../../types';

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

export const BASE_FIXTURES: Record<'challenge' | 'extended', ScenarioDataset> = {
  challenge: challengeFixture as unknown as ScenarioDataset,
  extended: extendedFixture as unknown as ScenarioDataset,
};

export function cloneDataset(dataset: ScenarioDataset): ScenarioDataset {
  return JSON.parse(JSON.stringify(dataset)) as ScenarioDataset;
}

export function summarizeProposals(
  proposals: RedistributionProposal[]
): RedistributionSummary {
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

export function summarizeForecasts(forecasts: ForecastItem[]): ForecastSummary {
  return {
    critical: forecasts.filter((f) => f.risk_level === 'critical').length,
    high: forecasts.filter((f) => f.risk_level === 'high').length,
    medium: forecasts.filter((f) => f.risk_level === 'medium').length,
    low: forecasts.filter((f) => f.risk_level === 'low').length,
  };
}

export function summarizeExpiry(batches: ExpiryRiskBatch[]): ExpirySummary {
  return {
    at_risk_batches: batches.length,
    total_units_likely_to_expire: batches.reduce(
      (sum, b) => sum + b.units_likely_to_expire,
      0
    ),
    estimated_wastage_value_usd: Number(
      batches.reduce((sum, b) => sum + b.estimated_wastage_value_usd, 0).toFixed(2)
    ),
  };
}

export function riskFromDays(days: number | null): RiskLevel {
  if (days === null) return 'low';
  if (days <= 7.0) return 'critical';
  if (days <= 14.0) return 'high';
  if (days <= 30.0) return 'medium';
  return 'low';
}

export function diffDays(laterIso: string, earlierIso: string): number {
  const msPerDay = 86_400_000;
  const a = Date.parse(`${laterIso}T00:00:00Z`);
  const b = Date.parse(`${earlierIso}T00:00:00Z`);
  return Math.round((a - b) / msPerDay);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function getScenarioFromStore(
  store: Partial<Record<ScenarioId, ScenarioDataset>>,
  target: ScenarioId
): ScenarioDataset {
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
