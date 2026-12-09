import { DataTable, PageErrorView, PageFrame, Skeleton } from '../components';
import {
  PROCUREMENT_COLUMNS,
  ProcurementSummaryGrid,
  SKIPPED_COLUMNS,
} from '../components/procurement/procurementColumns';
import { useProcurementData } from '../hooks/useProcurementData';
import type { ProcurementUrgency } from '../types';

export function ProcurementPage() {
  const {
    data,
    isLoading,
    error,
    retry,
    scenario,
    urgencyFilter,
    setUrgencyFilter,
    filteredRows,
    liveStatus,
  } = useProcurementData();

  if (error) {
    return (
      <PageErrorView
        pageTitle="Intelligent Procurement Planning"
        errorTitle="Unable to load procurement recommendations"
        message={error.message}
        onRetry={retry}
        liveText={liveStatus}
      />
    );
  }

  const skippedCount = data?.skipped_recommendations?.length ?? 0;
  const emptyDescription =
    skippedCount > 0
      ? 'Incoming peer redistribution transfers currently cover all urgent shortfalls (see deferred items below).'
      : 'Switch the urgency filter or scenario to view other procurement lines.';

  return (
    <PageFrame
      title="Intelligent Procurement Planning"
      subtitle={`Reorder points, recommended quantities, order-by deadlines, and supplier lead times across ${scenario} scenario.`}
      liveText={liveStatus}
      actions={
        <div className="field-group">
          <label htmlFor="procurement-urgency-filter" className="field-label">
            Order urgency
          </label>
          <select
            id="procurement-urgency-filter"
            className="field-control"
            value={urgencyFilter}
            onChange={(e) =>
              setUrgencyFilter(e.target.value as 'all' | ProcurementUrgency)
            }
          >
            <option value="all">All recommendations</option>
            <option value="immediate">Immediate</option>
            <option value="soon">Soon</option>
            <option value="planned">Planned</option>
          </select>
        </div>
      }
    >
      <ProcurementSummaryGrid data={data} isLoading={isLoading} />

      {isLoading ? (
        <div className="panel-card">
          <Skeleton lines={5} height="2rem" label="Loading procurement table" />
        </div>
      ) : (
        <>
          <DataTable
            caption="Supplier Reorder Recommendations"
            captionSubtitle="Calculated from EWMA consumption trends, supplier lead times, and safety stock buffers"
            columns={PROCUREMENT_COLUMNS}
            rows={filteredRows}
            getRowKey={(r) => r.id}
            initialSort={{ key: 'order_by_date', direction: 'asc' }}
            emptyTitle="No reorder recommendations match this urgency"
            emptyDescription={emptyDescription}
          />

          {data?.skipped_recommendations && skippedCount > 0 ? (
            <DataTable
              caption="Orders Covered by Pending Redistribution Transfers"
              captionSubtitle="Supplier orders automatically skipped where peer transfers already lift effective stock above the reorder point"
              columns={SKIPPED_COLUMNS}
              rows={data.skipped_recommendations}
              getRowKey={(s) => `${s.facility_id}::${s.medicine_id}`}
            />
          ) : null}
        </>
      )}
    </PageFrame>
  );
}
