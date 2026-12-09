import type {
  ExplainRequest,
  ExplainResponse,
  ExpiryQueryParams,
  ExpiryResponse,
  FacilitiesResponse,
  ForecastItem,
  ForecastQueryParams,
  ForecastResponse,
  HealthResponse,
  InventoryQueryParams,
  InventoryResponse,
  ProcurementQueryParams,
  ProcurementResponse,
  RedistributionDecisionRequest,
  RedistributionDecisionResponse,
  RedistributionQueryParams,
  RedistributionResponse,
  ScenarioDataset,
  ScenarioId,
  UploadInventoryResponse,
} from '../types';
import {
  BASE_FIXTURES,
  MockApiError,
  cloneDataset,
  getScenarioFromStore,
  summarizeExpiry,
  summarizeForecasts,
  summarizeProposals,
} from './mock/mockHelpers';
import { decideRedistributionInStore } from './mock/mockRedistribution';
import { buildMockExplanation } from './mock/mockExplain';
import { parseAndStoreUploadedCsv } from './mock/mockCsvUpload';

export { MockApiError };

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

function getDataset(scenario?: ScenarioId): ScenarioDataset {
  return getScenarioFromStore(store, scenario ?? activeScenario);
}

function filterByFacilityAndMedicine<
  T extends { facility_id: string; medicine_id: string },
>(
  items: T[],
  params?: { facility_id?: string; medicine_id?: string }
): T[] {
  return items.filter(
    (item) =>
      (!params?.facility_id || item.facility_id === params.facility_id) &&
      (!params?.medicine_id || item.medicine_id === params.medicine_id)
  );
}

function filterForecasts(
  forecasts: ForecastItem[],
  params?: ForecastQueryParams
): ForecastItem[] {
  const byPair = filterByFacilityAndMedicine(forecasts, params);
  const byRisk = params?.risk_level
    ? byPair.filter((f) => f.risk_level === params.risk_level)
    : byPair;
  if (params?.include_history) {
    return byRisk;
  }
  return byRisk.map((item) => {
    const nextItem = { ...item };
    delete nextItem.history;
    return nextItem;
  });
}

export function mockGetHealth(): HealthResponse {
  const available: ScenarioId[] = ['challenge', 'extended'];
  if (store.uploaded) {
    available.push('uploaded');
  }
  const current = getDataset(activeScenario);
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
  return cloneDataset(getDataset(scenario)).facilities;
}

export function mockGetInventory(params?: InventoryQueryParams): InventoryResponse {
  const dataset = cloneDataset(getDataset(params?.scenario));
  const items = filterByFacilityAndMedicine(dataset.inventory.items, params);
  return {
    ...dataset.inventory,
    count: items.length,
    items,
  };
}

export function mockGetForecast(params?: ForecastQueryParams): ForecastResponse {
  const dataset = cloneDataset(getDataset(params?.scenario));
  const forecasts = filterForecasts(dataset.forecast.forecasts, params);
  return {
    ...dataset.forecast,
    window_days: params?.window_days ?? dataset.forecast.window_days,
    summary: summarizeForecasts(forecasts),
    forecasts,
  };
}

export function mockGetExpiry(params?: ExpiryQueryParams): ExpiryResponse {
  const dataset = cloneDataset(getDataset(params?.scenario));
  const horizon = params?.horizon_days ?? dataset.expiry.horizon_days;
  const withinHorizon = dataset.expiry.batches.filter(
    (b) => b.days_to_expiry <= horizon
  );
  const batches = filterByFacilityAndMedicine(withinHorizon, params);
  return {
    ...dataset.expiry,
    horizon_days: horizon,
    summary: summarizeExpiry(batches),
    batches,
  };
}

export function mockGetRedistribution(
  params?: RedistributionQueryParams
): RedistributionResponse {
  const dataset = cloneDataset(getDataset(params?.scenario));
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

export function mockDecideRedistribution(
  id: string,
  body: RedistributionDecisionRequest,
  scenario?: ScenarioId
): RedistributionDecisionResponse {
  return decideRedistributionInStore(store, id, body, scenario);
}

export function mockGetProcurement(
  params?: ProcurementQueryParams
): ProcurementResponse {
  const dataset = cloneDataset(getDataset(params?.scenario));
  const byPair = filterByFacilityAndMedicine(
    dataset.procurement.recommendations,
    params
  );
  const recs = params?.urgency
    ? byPair.filter((r) => r.urgency === params.urgency)
    : byPair;

  return {
    ...dataset.procurement,
    summary: {
      total_recommendations: recs.length,
      immediate_orders: recs.filter((r) => r.urgency === 'immediate').length,
      total_recommended_units: recs.reduce(
        (sum, r) => sum + r.recommended_quantity,
        0
      ),
      estimated_total_cost_usd: Number(
        recs.reduce((sum, r) => sum + r.estimated_cost_usd, 0).toFixed(2)
      ),
    },
    recommendations: recs,
  };
}

export function mockExplain(request: ExplainRequest): ExplainResponse {
  return buildMockExplanation(getDataset(request.scenario), request);
}

export async function mockUploadInventory(
  file: File,
  scenarioName: ScenarioId = 'uploaded'
): Promise<UploadInventoryResponse> {
  const response = await parseAndStoreUploadedCsv(file, scenarioName, store);
  activeScenario = scenarioName;
  return response;
}
