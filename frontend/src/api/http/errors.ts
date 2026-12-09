import type { ApiErrorCode, ApiErrorEnvelope } from '../../types';

export interface ApiClientErrorOptions {
  details?: Record<string, unknown>;
  retryable?: boolean;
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
    options: ApiClientErrorOptions = {}
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.retryable = options.retryable ?? false;
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function isTimeoutError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'TimeoutError';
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
    return new ApiClientError(err.status, err.envelope.error.code, err.envelope.error.message, {
      details: err.envelope.error.details,
      retryable,
    });
  }
  const message =
    err instanceof Error ? err.message : 'Unexpected network or API error.';
  return new ApiClientError(0, 'NETWORK_ERROR', message, { retryable: true });
}

export async function parseHttpError(
  response: Response,
  shouldRetry: boolean
): Promise<ApiClientError> {
  let envelope: ApiErrorEnvelope | null = null;
  try {
    envelope = (await response.json()) as ApiErrorEnvelope;
  } catch {
    envelope = null;
  }
  const code = envelope?.error.code ?? 'INTERNAL_ERROR';
  const fallback = `HTTP ${response.status}: ${response.statusText || 'Request failed'}`;
  const message = envelope?.error.message ?? fallback;
  const retryable = shouldRetry && (response.status >= 500 || response.status === 429);
  return new ApiClientError(response.status, code, message, {
    details: envelope?.error.details,
    retryable,
  });
}

