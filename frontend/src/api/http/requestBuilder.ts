function isPrimitiveParam(value: unknown): value is string | number | boolean {
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

export function buildQuery(params?: object): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (isPrimitiveParam(value) && value !== '') {
      search.set(key, String(value));
    }
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : '';
}

export function isIdempotentMethod(method?: string): boolean {
  const normalized = (method ?? 'GET').toUpperCase();
  return normalized === 'GET' || normalized === 'HEAD' || normalized === 'OPTIONS';
}

export function buildRequestHeaders(apiKey: string, init: RequestInit): Headers {
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  // Any VITE_API_KEY value is public in the browser bundle; use only a low-privilege demo key.
  if (apiKey && !headers.has('X-API-Key')) {
    headers.set('X-API-Key', apiKey);
  }
  return headers;
}

export interface TimeoutHandle {
  readonly signal: AbortSignal;
  cleanup: () => void;
}

export function createTimeoutHandle(
  timeoutMs: number,
  outerSignal?: AbortSignal
): TimeoutHandle {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => {
    controller.abort(new DOMException('Request timed out.', 'TimeoutError'));
  }, timeoutMs);
  const onOuterAbort = () => {
    controller.abort(outerSignal?.reason);
  };
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      globalThis.clearTimeout(timeoutId);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    },
  };
}
