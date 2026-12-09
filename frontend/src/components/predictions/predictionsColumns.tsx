import { RiskBadge, type DataTableColumn } from '../index';
import type { ForecastItem, RiskLevel } from '../../types';

const URGENCY_RANK: Record<RiskLevel, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function createPredictionsColumns(
  selectedKey: string | null,
  onToggleKey: (key: string | null) => void
): DataTableColumn<ForecastItem>[] {
  return [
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
              onToggleKey(isOpen ? null : rowKey);
            }}
          >
            {isOpen ? 'Hide trend' : 'View trend'}
          </button>
        );
      },
    },
  ];
}

