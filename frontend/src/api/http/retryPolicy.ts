import { isAbortError, normalizeError, type ApiClientError } from './errors';

export interface RetryPolicyOptions {
  readonly retries: number;
  readonly retryDelayMs: number;
  readonly retryOnError?: boolean;
  readonly signal?: AbortSignal;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function resolveRetryOrThrow(
  rawError: unknown,
  attempt: number,
  policy: RetryPolicyOptions
): ApiClientError {
  if (isAbortError(rawError)) {
    throw rawError;
  }
  const normalized = normalizeError(rawError);
  const retryOnError = policy.retryOnError ?? true;
  if (!retryOnError || !normalized.retryable || attempt >= policy.retries) {
    throw normalized;
  }
  return normalized;
}

export async function runWithRetry<T>(
  operation: (signal?: AbortSignal) => Promise<T>,
  policy: RetryPolicyOptions
): Promise<T> {
  for (let attempt = 0; attempt <= policy.retries; attempt += 1) {
    if (policy.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    try {
      return await operation(policy.signal);
    } catch (rawError) {
      resolveRetryOrThrow(rawError, attempt, policy);
      await sleep(policy.retryDelayMs * 2 ** attempt, policy.signal);
    }
  }
  throw new DOMException('Retry attempts exhausted.', 'AbortError');
}
