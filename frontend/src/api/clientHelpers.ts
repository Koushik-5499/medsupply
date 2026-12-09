import type { ApiErrorCode, ApiErrorEnvelope } from '../types';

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

export function resolveUseMock(): boolean {
  const flag = import.meta.env.VITE_USE_MOCK;
  return String(flag ?? 'false').toLowerCase() === 'true';
}

export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function resolveBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  if (raw === undefined) {
    return 'http://localhost:8000';
  }
  const normalized = String(raw).trim();
  if (normalized === '' || normalized === '/' || normalized === 'same-origin') {
    return '';
  }
  return trimTrailingSlashes(normalized);
}

export function resolveApiKey(): string {
  return String(import.meta.env.VITE_API_KEY ?? '').trim();
}

export function resolveUserRole(): ClientUserRole {
  const raw = String(import.meta.env.VITE_USER_ROLE ?? 'pharmacist')
    .trim()
    .toLowerCase();
  return raw === 'viewer' ? 'viewer' : 'pharmacist';
}

export function buildQuery(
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

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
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

export function normalizeError(err: unknown): ApiClientError {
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
