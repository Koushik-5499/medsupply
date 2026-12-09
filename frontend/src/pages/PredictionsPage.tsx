import { useMemo } from 'react';
import { PageErrorView, PageFrame } from '../components';
import { createPredictionsColumns } from '../components/predictions/predictionsColumns';
import {
  PredictionsPanelsSection,
  PredictionsTabButtons,
} from '../components/predictions/PredictionsSections';
import { usePredictionsData } from '../hooks/usePredictionsData';

export function PredictionsPage() {
  const pred = usePredictionsData();
  const { selectedKey, setSelectedKey } = pred;
  const columns = useMemo(
    () => createPredictionsColumns(selectedKey, setSelectedKey),
    [selectedKey, setSelectedKey]
  );

  if (pred.error) {
    return (
      <PageErrorView
        pageTitle="Predictive Stockout & Expiry Intelligence"
        errorTitle="Unable to load predictions"
        message={pred.error.message}
        onRetry={pred.retry}
        liveText={pred.liveStatus}
      />
    );
  }

  return (
    <PageFrame
      title="Predictive Stockout & Expiry Intelligence"
      subtitle={`Urgency-ranked stockout forecasts and near-expiry batch mitigation across ${pred.scenario} scenario.`}
      liveText={pred.liveStatus}
      actions={
        <PredictionsTabButtons
          activeTab={pred.activeTab}
          forecastCount={pred.sortedForecasts.length}
          expiryCount={pred.data?.expiry.summary.at_risk_batches ?? 0}
          predictionsTabRef={pred.predictionsTabRef}
          expiryTabRef={pred.expiryTabRef}
          onSelectTab={pred.setActiveTab}
          onTabKeyDown={pred.handleTabKeyDown}
        />
      }
    >
      <PredictionsPanelsSection pred={pred} columns={columns} />
    </PageFrame>
  );
}
