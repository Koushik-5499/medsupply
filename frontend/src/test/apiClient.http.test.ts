import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, MedSupplyApiClient } from '../api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_DECISION_RESPONSE = {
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
};

async function testTransient503Retry() {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      jsonResponse({ error: { code: 'INTERNAL_ERROR', message: 'Temporary overload' } }, 503)
    )
    .mockResolvedValueOnce(
      jsonResponse({
        status: 'ok',
        service: 'medsupply-api',
        version: '1.0.0',
        as_of_date: '2026-12-07',
        active_scenario: 'challenge',
        available_scenarios: ['challenge', 'extended'],
        data_mode: 'simulated',
        ai_provider: { configured: false, model: null, fallback_mode: 'rules' },
        timestamp: '2026-12-07T00:00:00Z',
      })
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
}

async function testNoRetryOn404() {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      jsonResponse({ error: { code: 'RESOURCE_NOT_FOUND', message: 'Not found' } }, 404)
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
}

async function testNonJson502Exhaustion() {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(() =>
      Promise.resolve(
        new Response('Bad Gateway', { status: 502, statusText: 'Bad Gateway' })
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
    await expect(httpClient.getProcurement({ scenario: 'challenge' })).rejects.toMatchObject({
      status: 502,
      code: 'INTERNAL_ERROR',
      retryable: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
}

async function testNetworkTimeoutError() {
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
    await expect(httpClient.getRedistribution({ scenario: 'challenge' })).rejects.toMatchObject({
      status: 408,
      code: 'NETWORK_ERROR',
    });
  } finally {
    vi.unstubAllGlobals();
  }
}

async function testJsonExplainAndFormUpload() {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      jsonResponse({
        summary: 'Live AI summary',
        why_it_happens: 'Reason',
        affected_facilities: [],
        recommended_actions: [],
        confidence: 0.94,
        factors: [],
        source: 'ai',
        generated_at: '2026-12-07T00:00:00Z',
      })
    )
    .mockResolvedValueOnce(
      jsonResponse({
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
      })
    );
  vi.stubGlobal('fetch', fetchMock);
  try {
    const httpClient = new MedSupplyApiClient({
      useMock: false,
      baseUrl: 'http://localhost:8000',
      retries: 0,
    });
    const exp = await httpClient.explain({ scenario: 'challenge', context_type: 'network' });
    expect(exp.source).toBe('ai');
    const file = new File(
      ['facility_id,medicine_id,batch_id,quantity,expiry_date\nFAC-A,MED-X,B1,10,2027-01-01'],
      'inv.csv',
      { type: 'text/csv' }
    );
    expect((await httpClient.uploadInventory(file)).rows_accepted).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
}

function testSameOriginBaseUrl() {
  expect(new MedSupplyApiClient({ useMock: false, baseUrl: '' }).getBaseUrl()).toBe('');
  expect(new MedSupplyApiClient({ useMock: false, baseUrl: '/' }).getBaseUrl()).toBe('');
}

async function testApiKeyAndRoleHeaders() {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(jsonResponse(SAMPLE_DECISION_RESPONSE));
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
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get('X-API-Key')).toBe('demo-low-priv-key');
    expect(headers.get('X-Role')).toBe('viewer');
  } finally {
    vi.unstubAllGlobals();
  }
}

describe('MedSupplyApiClient (HTTP fetch mode & retries)', () => {
  it('retries transient 503 errors before succeeding', testTransient503Retry);
  it('does not retry non-retryable 404 errors', testNoRetryOn404);
  it('handles non-JSON 500 error responses after exhausting retries', testNonJson502Exhaustion);
  it('handles network timeout errors cleanly', testNetworkTimeoutError);
  it('posts JSON explain and multipart FormData upload in HTTP mode', testJsonExplainAndFormUpload);
  it('supports empty/same-origin baseUrl values without falling back to localhost', testSameOriginBaseUrl);
  it('sends configured X-API-Key and X-Role headers on HTTP requests', testApiKeyAndRoleHeaders);
});

