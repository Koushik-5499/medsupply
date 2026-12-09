import type { RequestOptions, TransportConfig } from './config';
import { runWithRetry, sleep } from './retryPolicy';

export type MockStoreModule = typeof import('../mockStore');

let mockStorePromise: Promise<MockStoreModule> | null = null;

function loadMockStore(): Promise<MockStoreModule> {
  mockStorePromise ??= import('../mockStore');
  return mockStorePromise;
}

export interface MockRequestContext {
  readonly mockLatencyMs: number;
  readonly transport: TransportConfig;
  readonly retryOnError: boolean;
}

export function executeMockRequest<T>(
  mockCall: (mock: MockStoreModule) => T | Promise<T>,
  context: MockRequestContext,
  options?: RequestOptions
): Promise<T> {
  return runWithRetry(
    async (signal) => {
      if (context.mockLatencyMs > 0) {
        await sleep(context.mockLatencyMs, signal);
      }
      const mock = await loadMockStore();
      return await mockCall(mock);
    },
    {
      retries: context.transport.retries,
      retryDelayMs: context.transport.retryDelayMs,
      retryOnError: options?.retryOnError ?? context.retryOnError,
      signal: options?.signal,
    }
  );
}

