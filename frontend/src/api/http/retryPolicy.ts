import { isAbortError, normalizeError } from './errors';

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

export async function runWithRetry<T>(
  operation: (signal?: AbortSignal) => Promise<T>,
  policy: RetryPolicyOptions
): Promise<T> {
  const retryOnError = policy.retryOnError ?? true;
  let attempt = 0;

  while (true) {
    if (policy.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    try {
      return await operation(policy.signal);
    } catch (rawError) {
      if (isAbortError(rawError)) {
        throw rawError;
      }
      const normalized = normalizeError(rawError);
      if (!retryOnError || !normalized.retryable || attempt >= policy.retries) {
        throw normalized;
      }
      const delay = policy.retryDelayMs * 2 ** attempt;
      attempt += 1;
      await sleep(delay, policy.signal);
    }
  }
}

