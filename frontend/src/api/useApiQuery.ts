import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClientError } from './client';

export interface ApiQueryState<T> {
  data: T | null;
  isLoading: boolean;
  error: ApiClientError | Error | null;
  retry: () => void;
}

/**
 * Centralized loading, error, abort, and retry state manager for API queries.
 */
export function useApiQuery<T>(
  queryFn: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[]
): ApiQueryState<T> {
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiClientError | Error | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const queryRef = useRef(queryFn);
  queryRef.current = queryFn;

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    setIsLoading(true);
    setError(null);

    queryRef
      .current(controller.signal)
      .then((result) => {
        if (active && !controller.signal.aborted) {
          setData(result);
          setIsLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) {
          return;
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setError(err instanceof Error ? err : new Error(String(err)));
        setIsLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, reloadNonce]);

  return { data, isLoading, error, retry };
}
