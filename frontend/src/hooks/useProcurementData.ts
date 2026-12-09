import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
import { useAppState } from '../context/AppStateContext';
import type { ProcurementResponse, ProcurementUrgency } from '../types';

function buildProcurementStatus(
  isLoading: boolean,
  error: Error | null,
  data: ProcurementResponse | null,
  filteredCount: number,
  scenario: string
): string {
  if (isLoading) return `Loading procurement plan for ${scenario}.`;
  if (error) return `Failed to load procurement recommendations: ${error.message}`;
  if (!data) return '';
  return `Showing ${filteredCount} supplier reorder recommendations (${data.summary.immediate_orders} immediate).`;
}

export function useProcurementData() {
  const { scenario } = useAppState();
  const [urgencyFilter, setUrgencyFilter] = useState<'all' | ProcurementUrgency>('all');

  const query = useApiQuery<ProcurementResponse>(
    (signal) => apiClient.getProcurement({ scenario }, { signal }),
    [scenario]
  );

  const filteredRows = useMemo(() => {
    if (!query.data) return [];
    if (urgencyFilter === 'all') return query.data.recommendations;
    return query.data.recommendations.filter((r) => r.urgency === urgencyFilter);
  }, [query.data, urgencyFilter]);

  const liveStatus = useMemo(
    () =>
      buildProcurementStatus(
        query.isLoading,
        query.error,
        query.data,
        filteredRows.length,
        scenario
      ),
    [query.isLoading, query.error, query.data, filteredRows.length, scenario]
  );

  return {
    ...query,
    scenario,
    urgencyFilter,
    setUrgencyFilter,
    filteredRows,
    liveStatus,
  };
}

