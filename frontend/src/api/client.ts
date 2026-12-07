import type {
  ApiErrorCode,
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
  RedistributionQueryParams,
  RedistributionResponse,
  ScenarioId,
  UploadInventoryResponse,
} from '../types';

type MockStoreModule = typeof import('./mockStore');

let mockStorePromise: Promise<MockStoreModule> | null = null;

function loadMockStore(): Promise<MockStoreModule> {
  mockStorePromise ??= import('./mockStore');
  return mockStorePromise;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorCode;
  public readonly details?: Record<string, unknown>;
  public readonly retryable: boolean;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
    retryable = false
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryable = retryable;
  }
}

export type ClientUserRole = 'viewer' | 'pharmacist';

export interface ApiClientConfig {
  useMock?: boolean;
  baseUrl?: string;
  apiKey?: string;
  userRole?: ClientUserRole;
  retries?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
  mockLatencyMs?: number;
}

export interface RequestOptions {
  signal?: AbortSignal;
  roleOverride?: ClientUserRole;
  retryOnError?: boolean;
}

function resolveUseMock(): boolean {
  const flag = import.meta.env.VITE_USE_MOCK;
  return String(flag ?? 'false').toLowerCase() === 'true';
}

function resolveBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  if (raw === undefined) {
    return 'http://localhost:8000';
  }
  const normalized = String(raw).trim();
  if (normalized === '' || normalized === '/' || normalized === 'same-origin') {
    return '';
  }
  return normalized.replace(/\/+$/, '');
}

function resolveApiKey(): string {
  return String(import.meta.env.VITE_API_KEY ?? '').trim();
}

function resolveUserRole(): ClientUserRole {
  const raw = String(import.meta.env.VITE_USER_ROLE ?? 'pharmacist')
    .trim()
    .toLowerCase();
  return raw === 'viewer' ? 'viewer' : 'pharmacist';
}

function buildQuery(
  params?: Record<string, string | number | boolean | undefined>
): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : '';
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isMockApiError(
  err: unknown
): err is { status: number; envelope: ApiErrorEnvelope } {
  return (
    err instanceof Error &&
    err.name === 'MockApiError' &&
    typeof (err as { status?: unknown }).status === 'number' &&
    typeof (err as { envelope?: unknown }).envelope === 'object' &&
    (err as { envelope?: unknown }).envelope !== null
  );
}

function normalizeError(err: unknown): ApiClientError {
  if (err instanceof ApiClientError) {
    return err;
  }
  if (isMockApiError(err)) {
    const retryable = err.status >= 500 || err.status === 429;
    return new ApiClientError(
      err.status,
      err.envelope.error.code,
      err.envelope.error.message,
      err.envelope.error.details,
      retryable
    );
  }
  const message =
    err instanceof Error ? err.message : 'Unexpected network or API error.';
  return new ApiClientError(0, 'NETWORK_ERROR', message, undefined, true);
}

export class MedSupplyApiClient {
  private readonly useMock: boolean;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly userRole: ClientUserRole;
  private readonly retries: number;
  private readonly retryDelayMs: number;
  private readonly timeoutMs: number;
  private readonly mockLatencyMs: number;

  constructor(config: ApiClientConfig = {}) {
    this.useMock = config.useMock ?? resolveUseMock();
    this.baseUrl = (config.baseUrl ?? resolveBaseUrl()).replace(/\/+$/, '');
    this.apiKey = (config.apiKey ?? resolveApiKey()).trim();
    this.userRole = config.userRole ?? resolveUserRole();
    this.retries = config.retries ?? 2;
    this.retryDelayMs = config.retryDelayMs ?? 250;
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.mockLatencyMs = config.mockLatencyMs ?? 0;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public getDefaultRole(): ClientUserRole {
    return this.userRole;
  }

  public isMockMode(): boolean {
    return this.useMock;
  }

  private async runWithRetry<T>(
    operation: (signal?: AbortSignal) => Promise<T>,
    options?: RequestOptions,
    retryOnError = true
  ): Promise<T> {
    let attempt = 0;

    while (true) {
      if (options?.signal?.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }

      try {
        return await operation(options?.signal);
      } catch (rawError) {
        if (isAbortError(rawError)) {
          throw rawError;
        }
        const normalized = normalizeError(rawError);
        if (!retryOnError || !normalized.retryable || attempt >= this.retries) {
          throw normalized;
        }
        const delay = this.retryDelayMs * Math.pow(2, attempt);
        attempt += 1;
        await sleep(delay, options?.signal);
      }
    }
  }

  private async runMock<T>(
    fn: (mock: MockStoreModule) => T | Promise<T>,
    options?: RequestOptions,
    retryOnError = false
  ): Promise<T> {
    return this.runWithRetry(
      async (signal) => {
        if (this.mockLatencyMs > 0) {
          await sleep(this.mockLatencyMs, signal);
        }
        const mock = await loadMockStore();
        return await fn(mock);
      },
      options,
      options?.retryOnError ?? retryOnError
    );
  }

  private async fetchJson<T>(
    path: string,
    init: RequestInit = {},
    options?: RequestOptions
  ): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase();
    const isIdempotentMethod =
      method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
    const shouldRetry = options?.retryOnError ?? isIdempotentMethod;

    return this.runWithRetry(
      async (outerSignal) => {
        const controller = new AbortController();
        const timeoutId = globalThis.setTimeout(
          () =>
            controller.abort(new DOMException('Request timed out.', 'TimeoutError')),
          this.timeoutMs
        );
        const onOuterAbort = () => controller.abort(outerSignal?.reason);
        outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

        try {
          const headers = new Headers(init.headers);
          if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
            headers.set('Content-Type', 'application/json');
          }
          // Any VITE_API_KEY value is public in the browser bundle; use only a low-privilege demo key.
          if (this.apiKey && !headers.has('X-API-Key')) {
            headers.set('X-API-Key', this.apiKey);
          }

          const response = await fetch(`${this.baseUrl}${path}`, {
            ...init,
            headers,
            signal: controller.signal,
          });

          if (!response.ok) {
            let envelope: ApiErrorEnvelope | null = null;
            try {
              envelope = (await response.json()) as ApiErrorEnvelope;
            } catch {
              envelope = null;
            }
            const code = envelope?.error?.code ?? 'INTERNAL_ERROR';
            const message =
              envelope?.error?.message ??
              `HTTP ${response.status}: ${response.statusText || 'Request failed'}`;
            const retryable =
              shouldRetry && (response.status >= 500 || response.status === 429);
            throw new ApiClientError(
              response.status,
              code,
              message,
              envelope?.error?.details,
              retryable
            );
          }

          return (await response.json()) as T;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'TimeoutError') {
            throw new ApiClientError(
              408,
              'NETWORK_ERROR',
              'Request timed out while contacting the MedSupply API.',
              undefined,
              shouldRetry
            );
          }
          throw err;
        } finally {
          globalThis.clearTimeout(timeoutId);
          outerSignal?.removeEventListener('abort', onOuterAbort);
        }
      },
      options,
      shouldRetry
    );
  }

  public getHealth(options?: RequestOptions): Promise<HealthResponse> {
    if (this.useMock) {
      return this.runMock((mock) => mock.mockGetHealth(), options, true);
    }
    return this.fetchJson<HealthResponse>('/api/health', { method: 'GET' }, options);
  }

  public getFacilities(
    scenario?: ScenarioId,
    options?: RequestOptions
  ): Promise<FacilitiesResponse> {
    if (this.useMock) {
      return this.runMock((mock) => mock.mockGetFacilities(scenario), options, true);
    }
    const query = buildQuery({ scenario });
    return this.fetchJson<FacilitiesResponse>(
      `/api/facilities${query}`,
      { method: 'GET' },
      options
    );
  }

  public getInventory(
    params?: InventoryQueryParams,
    options?: RequestOptions
  ): Promise<InventoryResponse> {
    if (this.useMock) {
      return this.runMock((mock) => mock.mockGetInventory(params), options, true);
    }
    const query = buildQuery(params as Record<string, string | undefined>);
    return this.fetchJson<InventoryResponse>(
      `/api/inventory${query}`,
      { method: 'GET' },
      options
    );
  }

  public getForecast(
    params?: ForecastQueryParams,
    options?: RequestOptions
  ): Promise<ForecastResponse> {
    if (this.useMock) {
      return this.runMock((mock) => mock.mockGetForecast(params), options, true);
    }
    const query = buildQuery(
      params as Record<string, string | number | boolean | undefined>
    );
    return this.fetchJson<ForecastResponse>(
      `/api/forecast${query}`,
      { method: 'GET' },
      options
    );
  }

  public getExpiry(
    params?: ExpiryQueryParams,
    options?: RequestOptions
  ): Promise<ExpiryResponse> {
    if (this.useMock) {
      return this.runMock((mock) => mock.mockGetExpiry(params), options, true);
    }
    const query = buildQuery(params as Record<string, string | number | undefined>);
    return this.fetchJson<ExpiryResponse>(
      `/api/expiry${query}`,
      { method: 'GET' },
      options
    );
  }

  public getRedistribution(
    params?: RedistributionQueryParams,
    options?: RequestOptions
  ): Promise<RedistributionResponse> {
    if (this.useMock) {
      return this.runMock((mock) => mock.mockGetRedistribution(params), options, true);
    }
    const query = buildQuery(params as Record<string, string | undefined>);
    return this.fetchJson<RedistributionResponse>(
      `/api/redistribution${query}`,
      { method: 'GET' },
      options
    );
  }

  public decideRedistribution(
    id: string,
    body: RedistributionDecisionRequest,
    scenario?: ScenarioId,
    options?: RequestOptions
  ): Promise<RedistributionDecisionResponse> {
    if (this.useMock) {
      return this.runMock(
        (mock) => mock.mockDecideRedistribution(id, body, scenario),
        options,
        false
      );
    }
    const query = buildQuery({ scenario });
    const role = options?.roleOverride ?? this.userRole;
    return this.fetchJson<RedistributionDecisionResponse>(
      `/api/redistribution/${encodeURIComponent(id)}/decision${query}`,
      {
        method: 'POST',
        headers: {
          'X-Role': role,
        },
        body: JSON.stringify(body),
      },
      options
    );
  }

  public getProcurement(
    params?: ProcurementQueryParams,
    options?: RequestOptions
  ): Promise<ProcurementResponse> {
    if (this.useMock) {
      return this.runMock((mock) => mock.mockGetProcurement(params), options, true);
    }
    const query = buildQuery(params as Record<string, string | undefined>);
    return this.fetchJson<ProcurementResponse>(
      `/api/procurement${query}`,
      { method: 'GET' },
      options
    );
  }

  public explain(
    body: ExplainRequest,
    options?: RequestOptions
  ): Promise<ExplainResponse> {
    if (this.useMock) {
      return this.runMock((mock) => mock.mockExplain(body), options, false);
    }
    return this.fetchJson<ExplainResponse>(
      '/api/explain',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      options
    );
  }

  public uploadInventory(
    file: File,
    scenarioName: ScenarioId = 'uploaded',
    options?: RequestOptions
  ): Promise<UploadInventoryResponse> {
    if (this.useMock) {
      return this.runMock(
        (mock) => mock.mockUploadInventory(file, scenarioName),
        options,
        false
      );
    }
    const formData = new FormData();
    formData.append('file', file);
    formData.append('scenario_name', scenarioName);
    return this.fetchJson<UploadInventoryResponse>(
      '/api/upload/inventory',
      {
        method: 'POST',
        body: formData,
      },
      options
    );
  }
}

export const apiClient = new MedSupplyApiClient();
