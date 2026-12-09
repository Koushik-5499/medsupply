import type {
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
import {
  resolveApiKey,
  resolveBaseUrl,
  resolveUseMock,
  resolveUserRole,
  trimTrailingSlashes,
  type ApiClientConfig,
  type ClientUserRole,
  type RequestOptions,
  type TransportConfig,
} from './http/config';
import { ApiClientError } from './http/errors';
import { executeMockRequest, type MockStoreModule } from './http/mockTransport';
import { buildQuery, isIdempotentMethod } from './http/requestBuilder';
import { executeJsonRequest } from './http/transport';

export {
  ApiClientError,
  type ApiClientConfig,
  type ClientUserRole,
  type RequestOptions,
};

function buildTransportConfig(config: ApiClientConfig): TransportConfig {
  return {
    baseUrl: trimTrailingSlashes(config.baseUrl ?? resolveBaseUrl()),
    apiKey: (config.apiKey ?? resolveApiKey()).trim(),
    retries: config.retries ?? 2,
    retryDelayMs: config.retryDelayMs ?? 250,
    timeoutMs: config.timeoutMs ?? 10_000,
  };
}

export class MedSupplyApiClient {
  private readonly useMock: boolean;
  private readonly userRole: ClientUserRole;
  private readonly mockLatencyMs: number;
  private readonly transport: TransportConfig;

  constructor(config: ApiClientConfig = {}) {
    this.useMock = config.useMock ?? resolveUseMock();
    this.userRole = config.userRole ?? resolveUserRole();
    this.mockLatencyMs = config.mockLatencyMs ?? 0;
    this.transport = buildTransportConfig(config);
  }

  public getBaseUrl(): string {
    return this.transport.baseUrl;
  }

  public getDefaultRole(): ClientUserRole {
    return this.userRole;
  }

  public isMockMode(): boolean {
    return this.useMock;
  }

  private request<T>(
    mockCall: (mock: MockStoreModule) => T | Promise<T>,
    path: string,
    init: RequestInit = { method: 'GET' },
    options?: RequestOptions
  ): Promise<T> {
    const retryOnError = isIdempotentMethod(init.method);
    if (this.useMock) {
      return executeMockRequest(
        mockCall,
        {
          mockLatencyMs: this.mockLatencyMs,
          transport: this.transport,
          retryOnError,
        },
        options
      );
    }
    return executeJsonRequest<T>(this.transport, path, init, options);
  }

  public getHealth(options?: RequestOptions): Promise<HealthResponse> {
    return this.request((m) => m.mockGetHealth(), '/api/health', undefined, options);
  }

  public getFacilities(
    scenario?: ScenarioId,
    options?: RequestOptions
  ): Promise<FacilitiesResponse> {
    return this.request(
      (m) => m.mockGetFacilities(scenario),
      `/api/facilities${buildQuery({ scenario })}`,
      undefined,
      options
    );
  }

  public getInventory(
    params?: InventoryQueryParams,
    options?: RequestOptions
  ): Promise<InventoryResponse> {
    return this.request(
      (m) => m.mockGetInventory(params),
      `/api/inventory${buildQuery(params)}`,
      undefined,
      options
    );
  }

  public getForecast(
    params?: ForecastQueryParams,
    options?: RequestOptions
  ): Promise<ForecastResponse> {
    return this.request(
      (m) => m.mockGetForecast(params),
      `/api/forecast${buildQuery(params)}`,
      undefined,
      options
    );
  }

  public getExpiry(
    params?: ExpiryQueryParams,
    options?: RequestOptions
  ): Promise<ExpiryResponse> {
    return this.request(
      (m) => m.mockGetExpiry(params),
      `/api/expiry${buildQuery(params)}`,
      undefined,
      options
    );
  }

  public getRedistribution(
    params?: RedistributionQueryParams,
    options?: RequestOptions
  ): Promise<RedistributionResponse> {
    return this.request(
      (m) => m.mockGetRedistribution(params),
      `/api/redistribution${buildQuery(params)}`,
      undefined,
      options
    );
  }

  public decideRedistribution(
    id: string,
    body: RedistributionDecisionRequest,
    scenario?: ScenarioId,
    options?: RequestOptions
  ): Promise<RedistributionDecisionResponse> {
    const role = options?.roleOverride ?? this.userRole;
    return this.request(
      (m) => m.mockDecideRedistribution(id, body, scenario),
      `/api/redistribution/${encodeURIComponent(id)}/decision${buildQuery({ scenario })}`,
      { method: 'POST', headers: { 'X-Role': role }, body: JSON.stringify(body) },
      options
    );
  }

  public getProcurement(
    params?: ProcurementQueryParams,
    options?: RequestOptions
  ): Promise<ProcurementResponse> {
    return this.request(
      (m) => m.mockGetProcurement(params),
      `/api/procurement${buildQuery(params)}`,
      undefined,
      options
    );
  }

  public explain(
    body: ExplainRequest,
    options?: RequestOptions
  ): Promise<ExplainResponse> {
    return this.request(
      (m) => m.mockExplain(body),
      '/api/explain',
      { method: 'POST', body: JSON.stringify(body) },
      options
    );
  }

  public uploadInventory(
    file: File,
    scenarioName: ScenarioId = 'uploaded',
    options?: RequestOptions
  ): Promise<UploadInventoryResponse> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('scenario_name', scenarioName);
    return this.request(
      (m) => m.mockUploadInventory(file, scenarioName),
      '/api/upload/inventory',
      { method: 'POST', body: formData },
      options
    );
  }
}

export const apiClient = new MedSupplyApiClient();
