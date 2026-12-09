import type { KeyboardEvent, RefObject } from 'react';
import { DataTable, Skeleton, type DataTableColumn } from '../index';
import type { usePredictionsData, PredictionsBundle } from '../../hooks/usePredictionsData';
import type { ForecastItem } from '../../types';
import { ExpiryTabPanel } from './ExpiryTabPanel';
import { ForecastDetailDrawer } from './ForecastDetailDrawer';

function PredictionTabItem({
  id,
  panelId,
  selected,
  tabRef,
  label,
  onSelect,
  onKeyDown,
}: Readonly<{
  id: string;
  panelId: string;
  selected: boolean;
  tabRef: RefObject<HTMLButtonElement | null>;
  label: string;
  onSelect: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
}>) {
  return (
    <button
      ref={tabRef}
      id={id}
      type="button"
      role="tab"
      className="page-tab-btn"
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      onKeyDown={onKeyDown}
      onClick={onSelect}
    >
      {label}
    </button>
  );
}

export function PredictionsTabButtons({
  activeTab,
  forecastCount,
  expiryCount,
  predictionsTabRef,
  expiryTabRef,
  onSelectTab,
  onTabKeyDown,
}: Readonly<{
  activeTab: 'predictions' | 'expiry';
  forecastCount: number;
  expiryCount: number;
  predictionsTabRef: RefObject<HTMLButtonElement | null>;
  expiryTabRef: RefObject<HTMLButtonElement | null>;
  onSelectTab: (tab: 'predictions' | 'expiry') => void;
  onTabKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
}>) {
  return (
    <div className="page-tablist" role="tablist" aria-label="Predictions views">
      <PredictionTabItem
        id="tab-predictions"
        panelId="panel-predictions"
        selected={activeTab === 'predictions'}
        tabRef={predictionsTabRef}
        label={`Stockout Predictions (${forecastCount})`}
        onKeyDown={onTabKeyDown}
        onSelect={() => {
          onSelectTab('predictions');
        }}
      />
      <PredictionTabItem
        id="tab-expiry"
        panelId="panel-expiry"
        selected={activeTab === 'expiry'}
        tabRef={expiryTabRef}
        label={`Expiry Risk (${expiryCount})`}
        onKeyDown={onTabKeyDown}
        onSelect={() => {
          onSelectTab('expiry');
        }}
      />
    </div>
  );
}

function PredictionsLoadingSkeleton() {
  return (
    <div className="panel-card">
      <Skeleton lines={6} height="2rem" label="Loading predictions and expiry data" />
    </div>
  );
}

function PredictionsTableSection({
  sortedForecasts,
  columns,
  selectedKey,
  selectedForecast,
  onSelectKey,
}: Readonly<{
  sortedForecasts: ForecastItem[];
  columns: DataTableColumn<ForecastItem>[];
  selectedKey: string | null;
  selectedForecast: ForecastItem | null;
  onSelectKey: (next: string | null | ((prev: string | null) => string | null)) => void;
}>) {
  return (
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
          onSelectKey((prev) => (prev === key ? null : key));
        }}
      />
      {selectedForecast ? (
        <ForecastDetailDrawer
          forecast={selectedForecast}
          onClose={() => {
            onSelectKey(null);
          }}
        />
      ) : null}
    </>
  );
}

function ForecastTabPanel({
  pred,
  columns,
}: Readonly<{
  pred: ReturnType<typeof usePredictionsData>;
  columns: DataTableColumn<ForecastItem>[];
}>) {
  const hidden = pred.activeTab !== 'predictions';
  let body = null;
  if (!hidden) {
    body =
      pred.isLoading || !pred.data ? (
        <PredictionsLoadingSkeleton />
      ) : (
        <PredictionsTableSection
          sortedForecasts={pred.sortedForecasts}
          columns={columns}
          selectedKey={pred.selectedKey}
          selectedForecast={pred.selectedForecast}
          onSelectKey={pred.setSelectedKey}
        />
      );
  }
  return (
    <div
      id="panel-predictions"
      role="tabpanel"
      aria-labelledby="tab-predictions"
      hidden={hidden}
      className="page-stack"
    >
      {body}
    </div>
  );
}

function ExpiryRiskTabPanel({
  pred,
}: Readonly<{ pred: ReturnType<typeof usePredictionsData> }>) {
  const hidden = pred.activeTab !== 'expiry';
  const bundle: PredictionsBundle | null = pred.data;
  let body = null;
  if (!hidden) {
    body =
      pred.isLoading || !bundle ? (
        <PredictionsLoadingSkeleton />
      ) : (
        <ExpiryTabPanel expiry={bundle.expiry} />
      );
  }
  return (
    <div
      id="panel-expiry"
      role="tabpanel"
      aria-labelledby="tab-expiry"
      hidden={hidden}
    >
      {body}
    </div>
  );
}

export function PredictionsPanelsSection({
  pred,
  columns,
}: Readonly<{
  pred: ReturnType<typeof usePredictionsData>;
  columns: DataTableColumn<ForecastItem>[];
}>) {
  return (
    <>
      <ForecastTabPanel pred={pred} columns={columns} />
      <ExpiryRiskTabPanel pred={pred} />
    </>
  );
}

