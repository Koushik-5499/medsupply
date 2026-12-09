import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MedSupplyApiClient, resetMockStore, useApiQuery } from '../api';

const client = new MedSupplyApiClient({ useMock: true });

async function testHealthMetadata() {
  const health = await client.getHealth();
  expect(health.status).toBe('ok');
  expect(health.data_mode).toBe('simulated');
  expect(health.active_scenario).toBe('challenge');
}

async function testChallengeInventoryTotals() {
  const inv = await client.getInventory({ scenario: 'challenge' });
  expect(inv.count).toBe(9);
  const lookup = Object.fromEntries(
    inv.items.map((item) => [`${item.medicine_id}:${item.facility_id}`, item.total_quantity])
  );
  expect(lookup).toEqual({
    'MED-X:FAC-A': 5,
    'MED-X:FAC-B': 100,
    'MED-X:FAC-C': 20,
    'MED-Y:FAC-A': 80,
    'MED-Y:FAC-B': 10,
    'MED-Y:FAC-C': 15,
    'MED-Z:FAC-A': 20,
    'MED-Z:FAC-B': 15,
    'MED-Z:FAC-C': 120,
  });
}

async function testChallengeForecastAndExpiry() {
  const forecast = await client.getForecast({ scenario: 'challenge' });
  const facAX = forecast.forecasts.find(
    (f) => f.facility_id === 'FAC-A' && f.medicine_id === 'MED-X'
  );
  expect(facAX?.avg_daily_consumption).toBe(1.25);
  expect(facAX?.days_to_stockout).toBe(4.0);
  expect(facAX?.risk_level).toBe('critical');

  const expiry = await client.getExpiry({ scenario: 'challenge' });
  const batchBX = expiry.batches.find((b) => b.batch_id === 'BAT-BX-01');
  expect(batchBX?.days_to_expiry).toBe(15);
  expect(batchBX?.units_likely_to_expire).toBe(15);
}

async function testExtendedColdChain() {
  const facilities = await client.getFacilities('extended');
  expect(facilities.count).toBe(5);
  const inv = await client.getInventory({ scenario: 'extended', medicine_id: 'MED-06' });
  expect(inv.items).toHaveLength(3);
  expect(inv.items.every((i) => i.cold_chain_required)).toBe(true);
}

async function testRedistributionApprovalAndDuplicateGuard() {
  const decision = await client.decideRedistribution(
    'RED-CHAL-001',
    { decision: 'approve', note: 'Morning van' },
    'challenge'
  );
  expect(decision.status).toBe('approved');
  expect(decision.inventory_updated).toBe(true);

  const updatedInv = await client.getInventory({ scenario: 'challenge', medicine_id: 'MED-X' });
  expect(updatedInv.items.find((i) => i.facility_id === 'FAC-A')?.total_quantity).toBe(20);
  expect(updatedInv.items.find((i) => i.facility_id === 'FAC-B')?.total_quantity).toBe(85);

  const updatedFacilities = await client.getFacilities('challenge');
  const facA = updatedFacilities.facilities.find((f) => f.facility_id === 'FAC-A');
  const facB = updatedFacilities.facilities.find((f) => f.facility_id === 'FAC-B');
  expect(facA?.total_stock_units).toBe(120);
  expect(facA?.critical_alerts).toBe(0);
  expect(facB?.total_stock_units).toBe(110);

  const updatedExpiry = await client.getExpiry({ scenario: 'challenge' });
  const batchBX = updatedExpiry.batches.find((b) => b.batch_id === 'BAT-BX-01');
  expect(batchBX?.quantity).toBe(30);
  expect(batchBX?.units_likely_to_expire).toBe(0);
  expect(updatedExpiry.summary.total_units_likely_to_expire).toBe(18);

  await expect(
    client.decideRedistribution('RED-CHAL-001', { decision: 'reject' }, 'challenge')
  ).rejects.toMatchObject({ status: 409, code: 'PROPOSAL_ALREADY_DECIDED' });
}

async function testNoPostAutoRetryOn503() {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Upstream busy' } }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    )
  );
  vi.stubGlobal('fetch', fetchMock);
  try {
    const httpClient = new MedSupplyApiClient({
      useMock: false,
      baseUrl: 'http://localhost:8000',
      retries: 2,
      retryDelayMs: 1,
    });
    await expect(httpClient.explain({ scenario: 'challenge', context_type: 'network' })).rejects.toMatchObject({ status: 503 });
    await expect(httpClient.decideRedistribution('RED-CHAL-001', { decision: 'approve' }, 'challenge')).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
}

async function testExplainAndCsvValidation() {
  const explanation = await client.explain({
    scenario: 'challenge',
    context_type: 'redistribution',
    entity_id: 'RED-CHAL-001',
  });
  expect(explanation.source).toBe('rules');
  expect(explanation.affected_facilities.length).toBeGreaterThan(0);
  expect(explanation.factors.length).toBeGreaterThan(0);

  const badFile = new File(['facility_id,medicine_id\nFAC-A,MED-X'], 'bad.csv', {
    type: 'text/csv',
  });
  await expect(client.uploadInventory(badFile)).rejects.toMatchObject({
    status: 422,
    code: 'INVALID_CSV_FORMAT',
  });
}

async function testUseApiQueryRecovery() {
  let shouldFail = true;
  const fetcher = vi.fn(() => {
    if (shouldFail) {
      return Promise.reject(new Error('Backend unavailable'));
    }
    return Promise.resolve({ count: 3 });
  });

  const { result } = renderHook(() => useApiQuery(fetcher, []));
  expect(result.current.isLoading).toBe(true);
  await waitFor(() => {
    expect(result.current.isLoading).toBe(false);
  });
  expect(result.current.error?.message).toBe('Backend unavailable');
  expect(result.current.data).toBeNull();

  shouldFail = false;
  act(() => {
    result.current.retry();
  });
  await waitFor(() => {
    expect(result.current.data).toEqual({ count: 3 });
  });
  expect(result.current.error).toBeNull();
}

describe('MedSupplyApiClient (mock mode)', () => {
  beforeEach(() => {
    resetMockStore();
  });
  it('returns simulated health metadata', testHealthMetadata);
  it('reproduces exact Challenge Example inventory totals', testChallengeInventoryTotals);
  it('matches Challenge Example stockout and expiry intelligence', testChallengeForecastAndExpiry);
  it('supports Extended scenario with 5 facilities and cold-chain medicine', testExtendedColdChain);
  it('approves redistribution, updates stock, and prevents duplicate decisions', testRedistributionApprovalAndDuplicateGuard);
  it('does not auto-retry non-idempotent POST requests on transient 503 errors', testNoPostAutoRetryOn503);
  it('generates rule-based explain output and validates CSV uploads', testExplainAndCsvValidation);
});

describe('useApiQuery', () => {
  it('handles loading, error, and retry recovery in one place', testUseApiQueryRecovery);
});

