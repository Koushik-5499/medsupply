import type { RequestOptions, TransportConfig } from './config';
import { ApiClientError, isTimeoutError, parseHttpError } from './errors';
import {
  buildRequestHeaders,
  createTimeoutHandle,
  isIdempotentMethod,
} from './requestBuilder';
import { runWithRetry } from './retryPolicy';

async function executeSingleAttempt<T>(
  config: TransportConfig,
  path: string,
  init: RequestInit,
  context: { readonly shouldRetry: boolean; readonly outerSignal?: AbortSignal }
): Promise<T> {
  const timeout = createTimeoutHandle(config.timeoutMs, context.outerSignal);
  try {
    const response = await fetch(`${config.baseUrl}${path}`, {
      ...init,
      headers: buildRequestHeaders(config.apiKey, init),
      signal: timeout.signal,
    });
    if (!response.ok) {
      throw await parseHttpError(response, context.shouldRetry);
    }
    return (await response.json()) as T;
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new ApiClientError(
        408,
        'NETWORK_ERROR',
        'Request timed out while contacting the MedSupply API.',
        { retryable: context.shouldRetry }
      );
    }
    throw err;
  } finally {
    timeout.cleanup();
  }
}

export function executeJsonRequest<T>(
  config: TransportConfig,
  path: string,
  init: RequestInit = {},
  options?: RequestOptions
): Promise<T> {
  const shouldRetry = options?.retryOnError ?? isIdempotentMethod(init.method);
  return runWithRetry(
    (outerSignal) =>
      executeSingleAttempt<T>(config, path, init, { shouldRetry, outerSignal }),
    {
      retries: config.retries,
      retryDelayMs: config.retryDelayMs,
      retryOnError: shouldRetry,
      signal: options?.signal,
    }
  );
}

