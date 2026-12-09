import { useMemo } from 'react';
import { DataTable, PageErrorView, PageFrame, Skeleton } from '../components';
import { ExpiryTabPanel } from '../components/predictions/ExpiryTabPanel';
import { ForecastDetailDrawer } from '../components/predictions/ForecastDetailDrawer';
import { createPredictionsColumns } from '../components/predictions/predictionsColumns';
import { usePredictionsData } from '../hooks/usePredictionsData';

export function PredictionsPage() {
  const {
    data,
    isLoading,
    error,
    retry,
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
  } = usePredictionsData();

  const columns = useMemo(
    () => createPredictionsColumns(selectedKey, setSelectedKey),
    [selectedKey, setSelectedKey]
  );

  if (error) {
    return (
      <PageErrorView
        pageTitle="Predictive Stockout & Expiry Intelligence"
        errorTitle="Unable to load predictions"
        message={error.message}
        onRetry={retry}
        liveText={liveStatus}
      />
    );
  }

  const loadingCard = (
    <div className="panel-card">
      <Skeleton lines={6} height="2rem" label="Loading predictions and expiry data" />
    </div>
  );

  return (
    <PageFrame
      title="Predictive Stockout & Expiry Intelligence"
      subtitle={`Urgency-ranked stockout forecasts and near-expiry batch mitigation across ${scenario} scenario.`}
      liveText={liveStatus}
      actions={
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
      }
    >
      <div
        id="panel-predictions"
        role="tabpanel"
        aria-labelledby="tab-predictions"
        hidden={activeTab !== 'predictions'}
        className="page-stack"
      >
        {activeTab === 'predictions' && (isLoading || !data ? loadingCard : null)}
        {activeTab === 'predictions' && !isLoading && data ? (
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
        ) : null}
      </div>

      <div
        id="panel-expiry"
        role="tabpanel"
        aria-labelledby="tab-expiry"
        hidden={activeTab !== 'expiry'}
      >
        {activeTab === 'expiry' && (isLoading || !data ? loadingCard : null)}
        {activeTab === 'expiry' && !isLoading && data ? (
          <ExpiryTabPanel expiry={data.expiry} />
        ) : null}
      </div>
    </PageFrame>
  );
}
