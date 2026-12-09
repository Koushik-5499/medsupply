import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { apiClient, useApiQuery } from '../api';
import { useAppState } from '../context/AppStateContext';
import type {
  ExpiryResponse,
  ForecastItem,
  ForecastResponse,
  RiskLevel,
} from '../types';

export interface PredictionsBundle {
  forecast: ForecastResponse;
  expiry: ExpiryResponse;
}

export const URGENCY_RANK: Record<RiskLevel, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function sortByUrgency(items: ForecastItem[]): ForecastItem[] {
  return [...items].sort((a, b) => {
    const rankDiff = URGENCY_RANK[a.risk_level] - URGENCY_RANK[b.risk_level];
    if (rankDiff !== 0) return rankDiff;
    const da = a.days_to_stockout ?? Number.POSITIVE_INFINITY;
    const db = b.days_to_stockout ?? Number.POSITIVE_INFINITY;
    return da - db;
  });
}

function buildPredictionsStatus(
  state: {
    isLoading: boolean;
    error: Error | null;
    selectedForecast: ForecastItem | null;
    data: PredictionsBundle | null;
    scenario: string;
  }
): string {
  if (state.isLoading) {
    return `Loading stockout predictions and expiry intelligence for ${state.scenario}.`;
  }
  if (state.error) return `Failed to load predictions: ${state.error.message}`;
  if (state.selectedForecast) {
    return `Opened consumption trend drawer for ${state.selectedForecast.medicine_name} at ${state.selectedForecast.facility_name}.`;
  }
  if (state.data) {
    return `Loaded ${state.data.forecast.forecasts.length} forecasts and ${state.data.expiry.batches.length} expiry alerts.`;
  }
  return '';
}

export function usePredictionsData() {
  const { scenario } = useAppState();
  const [activeTab, setActiveTab] = useState<'predictions' | 'expiry'>('predictions');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const predictionsTabRef = useRef<HTMLButtonElement>(null);
  const expiryTabRef = useRef<HTMLButtonElement>(null);

  const query = useApiQuery<PredictionsBundle>(async (signal) => {
    const [forecast, expiry] = await Promise.all([
      apiClient.getForecast({ scenario, include_history: true }, { signal }),
      apiClient.getExpiry({ scenario, horizon_days: 30 }, { signal }),
    ]);
    return { forecast, expiry };
  }, [scenario]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    let nextTab: 'predictions' | 'expiry' | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      nextTab = activeTab === 'predictions' ? 'expiry' : 'predictions';
    } else if (event.key === 'Home') {
      nextTab = 'predictions';
    } else if (event.key === 'End') {
      nextTab = 'expiry';
    }
    if (!nextTab) return;
    event.preventDefault();
    setActiveTab(nextTab);
    const targetRef = nextTab === 'predictions' ? predictionsTabRef : expiryTabRef;
    targetRef.current?.focus();
  };

  const sortedForecasts = useMemo(
    () => (query.data ? sortByUrgency(query.data.forecast.forecasts) : []),
    [query.data]
  );

  const selectedForecast = useMemo(
    () =>
      selectedKey
        ? (sortedForecasts.find(
            (f) => `${f.facility_id}::${f.medicine_id}` === selectedKey
          ) ?? null)
        : null,
    [sortedForecasts, selectedKey]
  );

  const liveStatus = useMemo(
    () =>
      buildPredictionsStatus({
        isLoading: query.isLoading,
        error: query.error,
        selectedForecast,
        data: query.data,
        scenario,
      }),
    [query.isLoading, query.error, selectedForecast, query.data, scenario]
  );

  return {
    ...query,
    scenario,
    activeTab,
    setActiveTab,
    selectedKey,
    setSelectedKey,
    predictionsTabRef,
    expiryTabRef,
    handleTabKeyDown,
    sortedForecasts,
    selectedForecast,
    liveStatus,
  };
}

