import type { ExpiryResponse, ExpiryRiskBatch } from '../../types';
import { DataTable, type DataTableColumn } from '../DataTable';
import { RiskBadge } from '../RiskBadge';
import { StatCard } from '../StatCard';
import { CriticalRiskIcon, InventoryIcon, PredictionsIcon } from '../Icons';

export type ExpiryActionCategory =
  'Transfer' | 'Prioritise use' | 'Discount' | 'Return';

export function classifyExpiryAction(batch: ExpiryRiskBatch): ExpiryActionCategory {
  const lower = batch.suggested_action.toLowerCase();
  if (lower.includes('transfer') || lower.includes('redistribut')) {
    return 'Transfer';
  }
  if (lower.includes('discount')) {
    return 'Discount';
  }
  if (lower.includes('return')) {
    return 'Return';
  }
  if (
    batch.days_to_expiry <= 10 ||
    lower.includes('fefo') ||
    lower.includes('priorit')
  ) {
    return 'Prioritise use';
  }
  return batch.units_likely_to_expire >= batch.quantity * 0.5 ? 'Return' : 'Discount';
}

const EXPIRY_COLUMNS: DataTableColumn<ExpiryRiskBatch>[] = [
  {
    key: 'batch_id',
    header: 'Batch ID',
    isRowHeader: true,
    sortable: true,
    sortValue: (b) => b.batch_id,
    render: (b) => <span className="mono-code">{b.batch_id}</span>,
  },
  {
    key: 'facility',
    header: 'Facility',
    sortable: true,
    sortValue: (b) => b.facility_name,
    render: (b) => b.facility_name,
  },
  {
    key: 'medicine',
    header: 'Medicine',
    sortable: true,
    sortValue: (b) => b.medicine_name,
    render: (b) => b.medicine_name,
  },
  {
    key: 'units_likely_to_expire',
    header: 'Units Likely to Expire',
    align: 'right',
    sortable: true,
    sortValue: (b) => b.units_likely_to_expire,
    render: (b) => `${b.units_likely_to_expire} / ${b.quantity}`,
  },
  {
    key: 'days_to_expiry',
    header: 'Days Left',
    align: 'right',
    sortable: true,
    sortValue: (b) => b.days_to_expiry,
    render: (b) => (
      <span>
        <strong>{b.days_to_expiry}d</strong>{' '}
        <span className="matrix-med-sub">{b.expiry_date}</span>
      </span>
    ),
  },
  {
    key: 'risk',
    header: 'Risk',
    sortable: true,
    sortValue: (b) => b.risk_level,
    render: (b) => <RiskBadge level={b.risk_level} />,
  },
  {
    key: 'suggested_action',
    header: 'Suggested Action',
    render: (b) => {
      const category = classifyExpiryAction(b);
      return (
        <div>
          <span className="action-tag">{category}</span>
          <span>{b.suggested_action}</span>
        </div>
      );
    },
  },
];

export interface ExpiryTabPanelProps {
  expiry: ExpiryResponse;
}

export function ExpiryTabPanel({ expiry }: ExpiryTabPanelProps) {
  return (
    <div className="page-stack">
      <section className="stats-grid" aria-label="Expiry summary metrics">
        <StatCard
          title="At-Risk Batches"
          value={expiry.summary.at_risk_batches}
          subtitle={`Within ${expiry.horizon_days} days`}
          icon={<PredictionsIcon />}
          accent={expiry.summary.at_risk_batches > 0 ? 'high' : 'low'}
        />
        <StatCard
          title="Units Likely to Expire"
          value={expiry.summary.total_units_likely_to_expire}
          subtitle="Projected unused before expiry"
          icon={<CriticalRiskIcon />}
          accent={expiry.summary.total_units_likely_to_expire > 0 ? 'critical' : 'low'}
        />
        <StatCard
          title="Estimated Wastage Value"
          value={`$${expiry.summary.estimated_wastage_value_usd.toFixed(2)}`}
          subtitle="Recoverable via FEFO or transfer"
          icon={<InventoryIcon />}
          accent="brand"
        />
      </section>

      <DataTable
        caption="Batches at Risk of Expiry"
        captionSubtitle="Options: Transfer, Prioritise use, Discount, or Return based on local burn rate and shelf life"
        columns={EXPIRY_COLUMNS}
        rows={expiry.batches}
        getRowKey={(b) => `${b.facility_id}-${b.batch_id}`}
        initialSort={{ key: 'days_to_expiry', direction: 'asc' }}
        emptyTitle="No batches nearing expiry"
        emptyDescription="All tracked inventory batches are expected to be consumed before their expiry dates."
      />
    </div>
  );
}
