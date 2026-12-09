import type {
  ProcurementRecommendation,
  ProcurementResponse,
  ProcurementUrgency,
  RiskLevel,
  SkippedProcurement,
} from '../../types';
import { CriticalRiskIcon, InventoryIcon, ProcurementIcon } from '../Icons';
import { RiskBadge, StatCard, type DataTableColumn } from '../index';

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

export const PROCUREMENT_COLUMNS: DataTableColumn<ProcurementRecommendation>[] = [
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

export const SKIPPED_COLUMNS: DataTableColumn<SkippedProcurement>[] = [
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

function resolveImmediateAccent(immediateCount: number): 'critical' | 'low' {
  return immediateCount > 0 ? 'critical' : 'low';
}

function buildProcurementStats(
  data: ProcurementResponse | null,
  isLoading: boolean
) {
  const summary = data?.summary;
  const totalLines = summary ? summary.total_recommendations : 0;
  const immediateCount = summary ? summary.immediate_orders : 0;
  const totalUnits = summary ? summary.total_recommended_units : 0;
  const costText = summary ? `$${summary.estimated_total_cost_usd.toFixed(2)}` : '$0.00';

  return [
    {
      title: 'Total Reorder Lines',
      value: totalLines,
      subtitle: 'Within 14-day reorder window',
      icon: <ProcurementIcon />,
      accent: 'brand' as const,
      loading: isLoading,
    },
    {
      title: 'Immediate Orders',
      value: immediateCount,
      subtitle: 'At or below reorder point',
      icon: <CriticalRiskIcon />,
      accent: resolveImmediateAccent(immediateCount),
      loading: isLoading,
    },
    {
      title: 'Recommended Units',
      value: totalUnits,
      subtitle: 'To restore 30-day target buffer',
      icon: <InventoryIcon />,
      accent: 'brand' as const,
      loading: isLoading,
    },
    {
      title: 'Estimated Order Cost',
      value: costText,
      subtitle: 'Simulated supplier cost',
      icon: <ProcurementIcon />,
      accent: 'brand' as const,
      loading: isLoading,
    },
  ];
}

export function ProcurementSummaryGrid({
  data,
  isLoading,
}: Readonly<{ data: ProcurementResponse | null; isLoading: boolean }>) {
  const cards = buildProcurementStats(data, isLoading);
  return (
    <section className="stats-grid" aria-label="Procurement summary metrics">
      {cards.map((card) => (
        <StatCard key={card.title} {...card} />
      ))}
    </section>
  );
}

