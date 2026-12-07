import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { apiClient, useApiQuery } from '../api';
import {
  DataTable,
  ErrorState,
  RiskBadge,
  Skeleton,
  type DataTableColumn,
} from '../components';
import { ForecastDetailDrawer } from '../components/predictions/ForecastDetailDrawer';
import { ExpiryTabPanel } from '../components/predictions/ExpiryTabPanel';
import { useAppState } from '../context/AppStateContext';
import type {
  ExpiryResponse,
  ForecastItem,
  ForecastResponse,
  RiskLevel,
} from '../types';

interface PredictionsBundle {
  forecast: ForecastResponse;
  expiry: ExpiryResponse;
}

const URGENCY_RANK: Record<RiskLevel, number> = {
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

export function PredictionsPage() {
  const { scenario } = useAppState();
  const [activeTab, setActiveTab] = useState<'predictions' | 'expiry'>('predictions');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const predictionsTabRef = useRef<HTMLButtonElement>(null);
  const expiryTabRef = useRef<HTMLButtonElement>(null);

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
    if (nextTab === 'predictions') {
      predictionsTabRef.current?.focus();
    } else {
      expiryTabRef.current?.focus();
    }
  };

  const { data, isLoading, error, retry } = useApiQuery<PredictionsBundle>(
    async (signal) => {
      const [forecast, expiry] = await Promise.all([
        apiClient.getForecast({ scenario, include_history: true }, { signal }),
        apiClient.getExpiry({ scenario, horizon_days: 30 }, { signal }),
      ]);
      return { forecast, expiry };
    },
    [scenario]
  );

  const sortedForecasts = useMemo(
    () => (data ? sortByUrgency(data.forecast.forecasts) : []),
    [data]
  );

  const selectedForecast = useMemo(() => {
    if (!selectedKey) return null;
    return (
      sortedForecasts.find(
        (f) => `${f.facility_id}::${f.medicine_id}` === selectedKey
      ) ?? null
    );
  }, [sortedForecasts, selectedKey]);

  const columns: DataTableColumn<ForecastItem>[] = useMemo(
    () => [
      {
        key: 'facility',
        header: 'Facility',
        isRowHeader: true,
        sortable: true,
        sortValue: (f) => f.facility_name,
        render: (f) => f.facility_name,
      },
      {
        key: 'medicine',
        header: 'Medicine',
        sortable: true,
        sortValue: (f) => f.medicine_name,
        render: (f) => f.medicine_name,
      },
      {
        key: 'current_stock',
        header: 'Current Stock',
        align: 'right',
        sortable: true,
        sortValue: (f) => f.current_stock,
        render: (f) => `${f.current_stock} units`,
      },
      {
        key: 'avg_daily_consumption',
        header: 'Avg Daily Use',
        align: 'right',
        sortable: true,
        sortValue: (f) => f.avg_daily_consumption,
        render: (f) => `${f.avg_daily_consumption}/day`,
      },
      {
        key: 'days_to_stockout',
        header: 'Days to Stockout',
        align: 'right',
        sortable: true,
        sortValue: (f) => f.days_to_stockout,
        render: (f) =>
          f.days_to_stockout !== null ? `${f.days_to_stockout}d` : 'Unlimited',
      },
      {
        key: 'predicted_stockout_date',
        header: 'Predicted Date',
        sortable: true,
        sortValue: (f) => f.predicted_stockout_date,
        render: (f) => f.predicted_stockout_date ?? 'N/A',
      },
      {
        key: 'risk',
        header: 'Risk',
        sortable: true,
        sortValue: (f) => URGENCY_RANK[f.risk_level],
        render: (f) => <RiskBadge level={f.risk_level} />,
      },
      {
        key: 'confidence',
        header: 'Confidence',
        align: 'right',
        sortable: true,
        sortValue: (f) => f.confidence,
        render: (f) => `${Math.round(f.confidence * 100)}%`,
      },
      {
        key: 'inspect',
        header: 'Trend',
        render: (f) => {
          const rowKey = `${f.facility_id}::${f.medicine_id}`;
          const isOpen = selectedKey === rowKey;
          return (
            <button
              type="button"
              className="btn btn-secondary"
              aria-expanded={isOpen}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedKey(isOpen ? null : rowKey);
              }}
            >
              {isOpen ? 'Hide trend' : 'View trend'}
            </button>
          );
        },
      },
    ],
    [selectedKey]
  );

  const liveStatus = useMemo(() => {
    if (isLoading)
      return `Loading stockout predictions and expiry intelligence for ${scenario}.`;
    if (error) return `Failed to load predictions: ${error.message}`;
    if (selectedForecast) {
      return `Opened consumption trend drawer for ${selectedForecast.medicine_name} at ${selectedForecast.facility_name}.`;
    }
    if (data) {
      return `Loaded ${data.forecast.forecasts.length} forecasts and ${data.expiry.batches.length} expiry alerts.`;
    }
    return '';
  }, [isLoading, error, selectedForecast, data, scenario]);

  if (error) {
    return (
      <div className="page-stack">
        <div className="sr-only" aria-live="polite">
          {liveStatus}
        </div>
        <h1 className="page-title">Predictive Stockout & Expiry Intelligence</h1>
        <ErrorState
          title="Unable to load predictions"
          message={error.message}
          onRetry={retry}
        />
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="sr-only" aria-live="polite">
        {liveStatus}
      </div>

      <div className="page-header">
        <div>
          <h1 className="page-title">Predictive Stockout & Expiry Intelligence</h1>
          <p className="page-subtitle">
            Urgency-ranked stockout forecasts and near-expiry batch mitigation across{' '}
            {scenario} scenario.
          </p>
        </div>

        <div className="page-tablist" role="tablist" aria-label="Predictions views">
          <button
            ref={predictionsTabRef}
            id="tab-predictions"
            type="button"
            role="tab"
            className="page-tab-btn"
            aria-selected={activeTab === 'predictions'}
            aria-controls="panel-predictions"
            tabIndex={activeTab === 'predictions' ? 0 : -1}
            onKeyDown={handleTabKeyDown}
            onClick={() => setActiveTab('predictions')}
          >
            Stockout Predictions ({sortedForecasts.length})
          </button>
          <button
            ref={expiryTabRef}
            id="tab-expiry"
            type="button"
            role="tab"
            className="page-tab-btn"
            aria-selected={activeTab === 'expiry'}
            aria-controls="panel-expiry"
            tabIndex={activeTab === 'expiry' ? 0 : -1}
            onKeyDown={handleTabKeyDown}
            onClick={() => setActiveTab('expiry')}
          >
            Expiry Risk ({data?.expiry.summary.at_risk_batches ?? 0})
          </button>
        </div>
      </div>

      <div
        id="panel-predictions"
        role="tabpanel"
        aria-labelledby="tab-predictions"
        hidden={activeTab !== 'predictions'}
        className="page-stack"
      >
        {activeTab === 'predictions' ? (
          isLoading || !data ? (
            <div className="panel-card">
              <Skeleton
                lines={6}
                height="2rem"
                label="Loading predictions and expiry data"
              />
            </div>
          ) : (
            <>
              <DataTable
                caption="Stockout Predictions by Urgency"
                captionSubtitle="Click any row or press View trend to inspect historical consumption and forecast details"
                columns={columns}
                rows={sortedForecasts}
                getRowKey={(f) => `${f.facility_id}::${f.medicine_id}`}
                selectedRowKey={selectedKey}
                onRowClick={(f) => {
                  const key = `${f.facility_id}::${f.medicine_id}`;
                  setSelectedKey((prev) => (prev === key ? null : key));
                }}
              />

              {selectedForecast ? (
                <ForecastDetailDrawer
                  forecast={selectedForecast}
                  onClose={() => setSelectedKey(null)}
                />
              ) : null}
            </>
          )
        ) : null}
      </div>

      <div
        id="panel-expiry"
        role="tabpanel"
        aria-labelledby="tab-expiry"
        hidden={activeTab !== 'expiry'}
      >
        {activeTab === 'expiry' ? (
          isLoading || !data ? (
            <div className="panel-card">
              <Skeleton
                lines={6}
                height="2rem"
                label="Loading predictions and expiry data"
              />
            </div>
          ) : (
            <ExpiryTabPanel expiry={data.expiry} />
          )
        ) : null}
      </div>
    </div>
  );
}
