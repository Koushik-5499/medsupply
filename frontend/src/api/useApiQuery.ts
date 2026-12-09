import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClientError } from './client';

export interface ApiQueryState<T> {
  data: T | null;
  isLoading: boolean;
  error: ApiClientError | Error | null;
  retry: () => void;
}

interface QueryResultState<T> {
  data: T | null;
  error: ApiClientError | Error | null;
  resolvedKey: string | null;
}

function subscribeQuery<T>(
  queryFn: (signal: AbortSignal) => Promise<T>,
  requestKey: string,
  setState: (next: QueryResultState<T>) => void
): () => void {
  const controller = new AbortController();
  let active = true;

  queryFn(controller.signal)
    .then((result) => {
      if (active && !controller.signal.aborted) {
        setState({ data: result, error: null, resolvedKey: requestKey });
      }
    })
    .catch((err: unknown) => {
      if (!active || controller.signal.aborted) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setState({
        data: null,
        error: err instanceof Error ? err : new Error(String(err)),
        resolvedKey: requestKey,
      });
    });

  return () => {
    active = false;
    controller.abort();
  };
}

/**
 * Centralized loading, error, abort, and retry state manager for API queries.
 */
export function useApiQuery<T>(
  queryFn: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[]
): ApiQueryState<T> {
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const requestKey = `${JSON.stringify(deps)}:${reloadNonce}`;
  const [state, setState] = useState<QueryResultState<T>>({
    data: null,
    error: null,
    resolvedKey: null,
  });

  const queryRef = useRef(queryFn);
  useEffect(() => {
    queryRef.current = queryFn;
  }, [queryFn]);

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(
    () => subscribeQuery((signal) => queryRef.current(signal), requestKey, setState),
    [requestKey]
  );

  const isLoading = state.resolvedKey !== requestKey;
  return {
    data: state.data,
    isLoading,
    error: isLoading ? null : state.error,
    retry,
  };
}
