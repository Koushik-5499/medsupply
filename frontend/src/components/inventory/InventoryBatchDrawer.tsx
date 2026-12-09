import type { RefObject } from 'react';
import type { InventoryBatch } from '../../types';
import { getExpiryRiskLevel } from '../../utils/supplyFormatting';
import { createBatchIdColumn, DataTable, RiskBadge, type DataTableColumn } from '../';
import { CloseIcon } from '../Icons';
import type { EnrichedCell } from './inventoryHelpers';

const BATCH_COLUMNS: DataTableColumn<InventoryBatch>[] = [
  createBatchIdColumn<InventoryBatch>(),
  {
    key: 'quantity',
    header: 'Quantity',
    align: 'right',
    sortable: true,
    sortValue: (b) => b.quantity,
    render: (b) => `${b.quantity} units`,
  },
  {
    key: 'expiry_date',
    header: 'Expiry Date',
    sortable: true,
    sortValue: (b) => b.expiry_date,
    render: (b) => b.expiry_date,
  },
  {
    key: 'days_to_expiry',
    header: 'Days to Expiry',
    align: 'right',
    sortable: true,
    sortValue: (b) => b.days_to_expiry,
    render: (b) => `${b.days_to_expiry} days`,
  },
  {
    key: 'received_date',
    header: 'Received',
    sortable: true,
    sortValue: (b) => b.received_date,
    render: (b) => b.received_date,
  },
  {
    key: 'status',
    header: 'Shelf-Life Risk',
    render: (b) => (
      <RiskBadge
        level={getExpiryRiskLevel(b.days_to_expiry)}
        label={b.days_to_expiry <= 30 ? 'Expiring soon' : 'Healthy shelf life'}
      />
    ),
  },
];

interface InventoryBatchDrawerProps {
  selectedCell: EnrichedCell;
  drawerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

function BatchDetailMeta({ selectedCell }: Readonly<{ selectedCell: EnrichedCell }>) {
  const coverLabel =
    selectedCell.daysOfCover !== null ? `${selectedCell.daysOfCover} days` : 'Unlimited';
  return (
    <div className="batch-detail-meta">
      <span>
        Total Stock:{' '}
        <strong>
          {selectedCell.item.total_quantity} {selectedCell.item.unit}
        </strong>
      </span>
      <span>
        Days of Cover: <strong>{coverLabel}</strong>
      </span>
      {selectedCell.forecast ? (
        <>
          <span>
            Daily Burn:{' '}
            <strong>{selectedCell.forecast.avg_daily_consumption}/day</strong>
          </span>
          <span>
            Predicted Stockout:{' '}
            <strong>{selectedCell.forecast.predicted_stockout_date ?? 'None'}</strong>
          </span>
        </>
      ) : null}
      <RiskBadge level={selectedCell.riskLevel} />
    </div>
  );
}

export function InventoryBatchDrawer({
  selectedCell,
  drawerRef,
  onClose,
}: Readonly<InventoryBatchDrawerProps>) {
  return (
    <section
      ref={drawerRef}
      tabIndex={-1}
      className="batch-detail-panel"
      aria-labelledby="batch-drawer-heading"
    >
      <div className="panel-header">
        <div>
          <h2 id="batch-drawer-heading" className="panel-title">
            {selectedCell.item.medicine_name} — {selectedCell.item.facility_name}
          </h2>
          <p className="panel-description">
            {selectedCell.item.generic_name} ({selectedCell.item.category})
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          <CloseIcon />
          <span>Close batch details</span>
        </button>
      </div>

      <BatchDetailMeta selectedCell={selectedCell} />

      <DataTable
        caption={`Batches for ${selectedCell.item.medicine_name} at ${selectedCell.item.facility_name}`}
        columns={BATCH_COLUMNS}
        rows={selectedCell.item.batches}
        getRowKey={(b) => b.batch_id}
        initialSort={{ key: 'expiry_date', direction: 'asc' }}
      />
    </section>
  );
}
