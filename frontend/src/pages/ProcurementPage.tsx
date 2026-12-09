import { DataTable, PageErrorView, PageFrame, Skeleton } from '../components';
import {
  PROCUREMENT_COLUMNS,
  ProcurementSummaryGrid,
  SKIPPED_COLUMNS,
} from '../components/procurement/procurementColumns';
import { useProcurementData } from '../hooks/useProcurementData';
import type {
  ProcurementRecommendation,
  ProcurementResponse,
  ProcurementUrgency,
} from '../types';

function UrgencyFilterSelect({
  value,
  onChange,
}: Readonly<{
  value: 'all' | ProcurementUrgency;
  onChange: (next: 'all' | ProcurementUrgency) => void;
}>) {
  return (
    <div className="field-group">
      <label htmlFor="procurement-urgency-filter" className="field-label">
        Order urgency
      </label>
      <select
        id="procurement-urgency-filter"
        className="field-control"
        value={value}
        onChange={(e) => {
          onChange(e.target.value as 'all' | ProcurementUrgency);
        }}
      >
        <option value="all">All recommendations</option>
        <option value="immediate">Immediate</option>
        <option value="soon">Soon</option>
        <option value="planned">Planned</option>
      </select>
    </div>
  );
}

function ProcurementTables({
  isLoading,
  data,
  filteredRows,
}: Readonly<{
  isLoading: boolean;
  data: ProcurementResponse | null;
  filteredRows: ProcurementRecommendation[];
}>) {
  if (isLoading) {
    return (
      <div className="panel-card">
        <Skeleton lines={5} height="2rem" label="Loading procurement table" />
      </div>
    );
  }
  const skippedRows = data?.skipped_recommendations ?? [];
  const emptyDescription =
    skippedRows.length > 0
      ? 'Incoming peer redistribution transfers currently cover all urgent shortfalls (see deferred items below).'
      : 'Switch the urgency filter or scenario to view other procurement lines.';

  return (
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
      {skippedRows.length > 0 ? (
        <DataTable
          caption="Orders Covered by Pending Redistribution Transfers"
          captionSubtitle="Supplier orders automatically skipped where peer transfers already lift effective stock above the reorder point"
          columns={SKIPPED_COLUMNS}
          rows={skippedRows}
          getRowKey={(s) => `${s.facility_id}::${s.medicine_id}`}
        />
      ) : null}
    </>
  );
}

export function ProcurementPage() {
  const proc = useProcurementData();

  if (proc.error) {
    return (
      <PageErrorView
        pageTitle="Intelligent Procurement Planning"
        errorTitle="Unable to load procurement recommendations"
        message={proc.error.message}
        onRetry={proc.retry}
        liveText={proc.liveStatus}
      />
    );
  }

  return (
    <PageFrame
      title="Intelligent Procurement Planning"
      subtitle={`Reorder points, recommended quantities, order-by deadlines, and supplier lead times across ${proc.scenario} scenario.`}
      liveText={proc.liveStatus}
      actions={
        <UrgencyFilterSelect
          value={proc.urgencyFilter}
          onChange={proc.setUrgencyFilter}
        />
      }
    >
      <ProcurementSummaryGrid data={proc.data} isLoading={proc.isLoading} />
      <ProcurementTables
        isLoading={proc.isLoading}
        data={proc.data}
        filteredRows={proc.filteredRows}
      />
    </PageFrame>
  );
}
