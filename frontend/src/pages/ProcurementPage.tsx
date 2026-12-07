import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
import {
  DataTable,
  ErrorState,
  RiskBadge,
  Skeleton,
  StatCard,
  type DataTableColumn,
} from '../components';
import { CriticalRiskIcon, InventoryIcon, ProcurementIcon } from '../components/Icons';
import { useAppState } from '../context/AppStateContext';
import type {
  ProcurementRecommendation,
  ProcurementResponse,
  ProcurementUrgency,
  RiskLevel,
  SkippedProcurement,
} from '../types';

const URGENCY_TO_RISK: Record<ProcurementUrgency, RiskLevel> = {
  immediate: 'critical',
  soon: 'high',
  planned: 'medium',
};

const URGENCY_LABEL: Record<ProcurementUrgency, string> = {
  immediate: 'Immediate',
  soon: 'Soon',
  planned: 'Planned',
};

const PROCUREMENT_COLUMNS: DataTableColumn<ProcurementRecommendation>[] = [
  {
    key: 'facility',
    header: 'Facility',
    isRowHeader: true,
    sortable: true,
    sortValue: (r) => r.facility_name,
    render: (r) => r.facility_name,
  },
  {
    key: 'medicine',
    header: 'Medicine',
    sortable: true,
    sortValue: (r) => r.medicine_name,
    render: (r) => r.medicine_name,
  },
  {
    key: 'current_stock',
    header: 'Current Stock',
    align: 'right',
    sortable: true,
    sortValue: (r) => r.current_stock,
    render: (r) => (
      <div>
        <strong>{r.current_stock}</strong>
        {r.effective_stock_after_transfers > r.current_stock ? (
          <div className="matrix-med-sub">
            {r.effective_stock_after_transfers} after transfers
          </div>
        ) : null}
      </div>
    ),
  },
  {
    key: 'reorder_point',
    header: 'Reorder Point',
    align: 'right',
    sortable: true,
    sortValue: (r) => r.reorder_point,
    render: (r) => `${r.reorder_point} units`,
  },
  {
    key: 'recommended_quantity',
    header: 'Recommended Qty',
    align: 'right',
    sortable: true,
    sortValue: (r) => r.recommended_quantity,
    render: (r) => <strong>{r.recommended_quantity} units</strong>,
  },
  {
    key: 'order_by_date',
    header: 'Order-By Date',
    sortable: true,
    sortValue: (r) => r.order_by_date,
    render: (r) => r.order_by_date,
  },
  {
    key: 'lead_time_days',
    header: 'Lead Time',
    align: 'right',
    sortable: true,
    sortValue: (r) => r.lead_time_days,
    render: (r) => `${r.lead_time_days} days`,
  },
  {
    key: 'urgency',
    header: 'Urgency',
    sortable: true,
    sortValue: (r) => r.urgency,
    render: (r) => (
      <RiskBadge level={URGENCY_TO_RISK[r.urgency]} label={URGENCY_LABEL[r.urgency]} />
    ),
  },
  {
    key: 'notes',
    header: 'Why',
    render: (r) => r.notes,
  },
];

const SKIPPED_COLUMNS: DataTableColumn<SkippedProcurement>[] = [
  {
    key: 'facility',
    header: 'Facility',
    isRowHeader: true,
    sortable: true,
    sortValue: (s) => s.facility_name,
    render: (s) => s.facility_name,
  },
  {
    key: 'medicine',
    header: 'Medicine',
    sortable: true,
    sortValue: (s) => s.medicine_name,
    render: (s) => s.medicine_name,
  },
  {
    key: 'current_stock',
    header: 'Current Stock',
    align: 'right',
    render: (s) => `${s.current_stock} units`,
  },
  {
    key: 'incoming_transfer_units',
    header: 'Pending Incoming',
    align: 'right',
    render: (s) => `+${s.incoming_transfer_units} units`,
  },
  {
    key: 'reorder_point',
    header: 'Reorder Point',
    align: 'right',
    render: (s) => `${s.reorder_point} units`,
  },
  {
    key: 'reason',
    header: 'Why Order Was Skipped',
    render: (s) => s.reason,
  },
];

export function ProcurementPage() {
  const { scenario } = useAppState();
  const [urgencyFilter, setUrgencyFilter] = useState<'all' | ProcurementUrgency>('all');

  const { data, isLoading, error, retry } = useApiQuery<ProcurementResponse>(
    (signal) => apiClient.getProcurement({ scenario }, { signal }),
    [scenario]
  );

  const filteredRows = useMemo(() => {
    if (!data) return [];
    if (urgencyFilter === 'all') return data.recommendations;
    return data.recommendations.filter((r) => r.urgency === urgencyFilter);
  }, [data, urgencyFilter]);

  const liveStatus = useMemo(() => {
    if (isLoading) return `Loading procurement plan for ${scenario}.`;
    if (error) return `Failed to load procurement recommendations: ${error.message}`;
    if (data) {
      return `Showing ${filteredRows.length} supplier reorder recommendations (${data.summary.immediate_orders} immediate).`;
    }
    return '';
  }, [isLoading, error, data, filteredRows.length, scenario]);

  if (error) {
    return (
      <div className="page-stack">
        <div className="sr-only" aria-live="polite">
          {liveStatus}
        </div>
        <h1 className="page-title">Intelligent Procurement Planning</h1>
        <ErrorState
          title="Unable to load procurement recommendations"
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
          <h1 className="page-title">Intelligent Procurement Planning</h1>
          <p className="page-subtitle">
            Reorder points, recommended quantities, order-by deadlines, and supplier
            lead times across {scenario} scenario.
          </p>
        </div>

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
      </div>

      <section className="stats-grid" aria-label="Procurement summary metrics">
        <StatCard
          title="Total Reorder Lines"
          value={data?.summary.total_recommendations ?? 0}
          subtitle="Within 14-day reorder window"
          icon={<ProcurementIcon />}
          accent="brand"
          loading={isLoading}
        />
        <StatCard
          title="Immediate Orders"
          value={data?.summary.immediate_orders ?? 0}
          subtitle="At or below reorder point"
          icon={<CriticalRiskIcon />}
          accent={data && data.summary.immediate_orders > 0 ? 'critical' : 'low'}
          loading={isLoading}
        />
        <StatCard
          title="Recommended Units"
          value={data?.summary.total_recommended_units ?? 0}
          subtitle="To restore 30-day target buffer"
          icon={<InventoryIcon />}
          accent="brand"
          loading={isLoading}
        />
        <StatCard
          title="Estimated Order Cost"
          value={
            data ? `$${data.summary.estimated_total_cost_usd.toFixed(2)}` : '$0.00'
          }
          subtitle="Simulated supplier cost"
          icon={<ProcurementIcon />}
          accent="brand"
          loading={isLoading}
        />
      </section>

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
            emptyDescription={
              data?.skipped_recommendations?.length
                ? 'Incoming peer redistribution transfers currently cover all urgent shortfalls (see deferred items below).'
                : 'Switch the urgency filter or scenario to view other procurement lines.'
            }
          />

          {data?.skipped_recommendations && data.skipped_recommendations.length > 0 ? (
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
    </div>
  );
}
