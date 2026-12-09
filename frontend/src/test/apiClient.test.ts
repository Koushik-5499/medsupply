import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  MedSupplyApiClient,
  resetMockStore,
  useApiQuery,
} from '../api';

describe('MedSupplyApiClient (mock mode)', () => {
  const client = new MedSupplyApiClient({ useMock: true });

  beforeEach(() => {
    resetMockStore();
  });

  it('returns simulated health metadata', async () => {
    const health = await client.getHealth();
    expect(health.status).toBe('ok');
    expect(health.data_mode).toBe('simulated');
    expect(health.active_scenario).toBe('challenge');
  });

  it('reproduces exact Challenge Example inventory totals', async () => {
    const inv = await client.getInventory({ scenario: 'challenge' });
    expect(inv.count).toBe(9);

    const lookup = Object.fromEntries(
      inv.items.map((item) => [
        `${item.medicine_id}:${item.facility_id}`,
        item.total_quantity,
      ])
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
  });

  it('matches Challenge Example stockout and expiry intelligence', async () => {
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
  });

  it('supports Extended scenario with 5 facilities and cold-chain medicine', async () => {
    const facilities = await client.getFacilities('extended');
    expect(facilities.count).toBe(5);

    const inv = await client.getInventory({
      scenario: 'extended',
      medicine_id: 'MED-06',
    });
    expect(inv.items).toHaveLength(3);
    expect(inv.items.every((i) => i.cold_chain_required)).toBe(true);
  });

  it('approves redistribution, updates stock, and prevents duplicate decisions', async () => {
    const decision = await client.decideRedistribution(
      'RED-CHAL-001',
      { decision: 'approve', note: 'Morning van' },
      'challenge'
    );
    expect(decision.status).toBe('approved');
    expect(decision.inventory_updated).toBe(true);

    const updatedInv = await client.getInventory({
      scenario: 'challenge',
      medicine_id: 'MED-X',
    });
    const facA = updatedInv.items.find((i) => i.facility_id === 'FAC-A');
    const facB = updatedInv.items.find((i) => i.facility_id === 'FAC-B');
    expect(facA?.total_quantity).toBe(20);
    expect(facB?.total_quantity).toBe(85);

    const updatedFacilities = await client.getFacilities('challenge');
    const facASummary = updatedFacilities.facilities.find(
      (f) => f.facility_id === 'FAC-A'
    );
    const facBSummary = updatedFacilities.facilities.find(
      (f) => f.facility_id === 'FAC-B'
    );
    expect(facASummary?.total_stock_units).toBe(120);
    expect(facASummary?.critical_alerts).toBe(0);
    expect(facBSummary?.total_stock_units).toBe(110);

    const updatedExpiry = await client.getExpiry({ scenario: 'challenge' });
    const batchBXAfter = updatedExpiry.batches.find((b) => b.batch_id === 'BAT-BX-01');
    expect(batchBXAfter?.quantity).toBe(30);
    expect(batchBXAfter?.units_likely_to_expire).toBe(0);
    expect(updatedExpiry.summary.total_units_likely_to_expire).toBe(18);

    await expect(
      client.decideRedistribution('RED-CHAL-001', { decision: 'reject' }, 'challenge')
    ).rejects.toMatchObject({
      status: 409,
      code: 'PROPOSAL_ALREADY_DECIDED',
    });
  });

  it('does not auto-retry non-idempotent POST requests on transient 503 errors', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: 'INTERNAL_ERROR', message: 'Upstream busy' },
        }),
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

      await expect(
        httpClient.explain({ scenario: 'challenge', context_type: 'network' })
      ).rejects.toMatchObject({ status: 503 });

      await expect(
        httpClient.decideRedistribution(
          'RED-CHAL-001',
          { decision: 'approve' },
          'challenge'
        )
      ).rejects.toMatchObject({ status: 503 });

      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('generates rule-based explain output and validates CSV uploads', async () => {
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
  });
});

describe('MedSupplyApiClient (HTTP fetch mode & retries)', () => {
  it('retries transient 503 errors before succeeding', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 'INTERNAL_ERROR', message: 'Temporary overload' },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'medsupply-api',
            version: '1.0.0',
            as_of_date: '2026-12-07',
            active_scenario: 'challenge',
            available_scenarios: ['challenge', 'extended'],
            data_mode: 'simulated',
            ai_provider: { configured: false, model: null, fallback_mode: 'rules' },
            timestamp: '2026-12-07T00:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    vi.stubGlobal('fetch', fetchMock);
    try {
      const httpClient = new MedSupplyApiClient({
        useMock: false,
        baseUrl: 'http://localhost:8000',
        retries: 1,
        retryDelayMs: 1,
      });

      const res = await httpClient.getHealth();
      expect(res.status).toBe('ok');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:8000/api/health',
        expect.objectContaining({ method: 'GET' })
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not retry non-retryable 404 errors', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: 'RESOURCE_NOT_FOUND', message: 'Not found' },
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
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

      await expect(httpClient.getFacilities('challenge')).rejects.toBeInstanceOf(
        ApiClientError
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('handles non-JSON 500 error responses after exhausting retries', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () =>
          new Response('Bad Gateway', { status: 502, statusText: 'Bad Gateway' })
      );

    vi.stubGlobal('fetch', fetchMock);
    try {
      const httpClient = new MedSupplyApiClient({
        useMock: false,
        baseUrl: 'http://localhost:8000',
        retries: 1,
        retryDelayMs: 1,
      });

      await expect(
        httpClient.getProcurement({ scenario: 'challenge' })
      ).rejects.toMatchObject({
        status: 502,
        code: 'INTERNAL_ERROR',
        retryable: true,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('handles network timeout errors cleanly', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException('Request timed out.', 'TimeoutError'));

    vi.stubGlobal('fetch', fetchMock);
    try {
      const httpClient = new MedSupplyApiClient({
        useMock: false,
        baseUrl: 'http://localhost:8000',
        retries: 0,
        retryDelayMs: 1,
      });

      await expect(
        httpClient.getRedistribution({ scenario: 'challenge' })
      ).rejects.toMatchObject({
        status: 408,
        code: 'NETWORK_ERROR',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('posts JSON explain and multipart FormData upload in HTTP mode', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            summary: 'Live AI summary',
            why_it_happens: 'Reason',
            affected_facilities: [],
            recommended_actions: [],
            confidence: 0.94,
            factors: [],
            source: 'ai',
            generated_at: '2026-12-07T00:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            scenario: 'uploaded',
            filename: 'inv.csv',
            rows_processed: 1,
            rows_accepted: 1,
            rows_rejected: 0,
            facilities_count: 1,
            medicines_count: 1,
            total_units: 10,
            warnings: [],
            uploaded_at: '2026-12-07T00:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    vi.stubGlobal('fetch', fetchMock);
    try {
      const httpClient = new MedSupplyApiClient({
        useMock: false,
        baseUrl: 'http://localhost:8000',
        retries: 0,
      });

      const exp = await httpClient.explain({
        scenario: 'challenge',
        context_type: 'network',
      });
      expect(exp.source).toBe('ai');

      const file = new File(
        [
          'facility_id,medicine_id,batch_id,quantity,expiry_date\nFAC-A,MED-X,B1,10,2027-01-01',
        ],
        'inv.csv',
        { type: 'text/csv' }
      );
      const up = await httpClient.uploadInventory(file);
      expect(up.rows_accepted).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('supports empty/same-origin baseUrl values without falling back to localhost', () => {
    const emptyClient = new MedSupplyApiClient({ useMock: false, baseUrl: '' });
    expect(emptyClient.getBaseUrl()).toBe('');

    const slashClient = new MedSupplyApiClient({ useMock: false, baseUrl: '/' });
    expect(slashClient.getBaseUrl()).toBe('');
  });

  it('sends configured X-API-Key and X-Role headers on HTTP requests', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'REDIST-001',
          status: 'approved',
          decided_at: '2026-12-07T08:00:00Z',
          decided_by: 'pharmacist',
          note: null,
          inventory_updated: true,
          proposal: {
            id: 'REDIST-001',
            from_facility: 'FAC-B',
            from_facility_name: 'Facility B',
            to_facility: 'FAC-A',
            to_facility_name: 'Facility A',
            medicine: 'MED-X',
            medicine_name: 'Medicine X',
            batch_id: 'BAT-BX-01',
            quantity: 19,
            distance_km: 45.9,
            transit_hours: 1.5,
            expiry_benefit: 14,
            expiry_benefit_summary: 'Saves 14 units',
            cold_chain_required: false,
            cold_chain_verified: true,
            status: 'approved',
            priority_score: 120,
            reasons: [],
            created_at: '2026-12-07T08:00:00Z',
            decided_at: '2026-12-07T08:05:00Z',
            decision_note: null,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    vi.stubGlobal('fetch', fetchMock);
    try {
      const httpClient = new MedSupplyApiClient({
        useMock: false,
        baseUrl: 'http://localhost:8000',
        apiKey: 'demo-low-priv-key',
        userRole: 'pharmacist',
        retries: 0,
      });

      await httpClient.decideRedistribution(
        'REDIST-001',
        { decision: 'approve' },
        'challenge',
        { roleOverride: 'viewer' }
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const init = fetchMock.mock.calls[0]?.[1];
      const headers = new Headers(init?.headers);
      expect(headers.get('X-API-Key')).toBe('demo-low-priv-key');
      expect(headers.get('X-Role')).toBe('viewer');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('useApiQuery', () => {
  it('handles loading, error, and retry recovery in one place', async () => {
    let shouldFail = true;
    const fetcher = vi.fn(async () => {
      if (shouldFail) {
        throw new Error('Backend unavailable');
      }
      return { count: 3 };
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
  });
});
