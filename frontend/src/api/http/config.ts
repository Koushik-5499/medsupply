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

export interface TransportConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly retries: number;
  readonly retryDelayMs: number;
  readonly timeoutMs: number;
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

