import { ErrorState, RiskBadge, type DataTableColumn } from '../index';
import type { EnrichedCell } from './inventoryHelpers';
import type { UploadInventoryResponse } from '../../types';

export const INVENTORY_FLAT_COLUMNS: DataTableColumn<EnrichedCell>[] = [
  {
    key: 'medicine',
    header: 'Medicine',
    isRowHeader: true,
    sortable: true,
    sortValue: (c) => c.item.medicine_name,
    render: (c) => (
      <div>
        <strong>{c.item.medicine_name}</strong>
        <div className="matrix-med-sub">{c.item.generic_name}</div>
      </div>
    ),
  },
  {
    key: 'facility',
    header: 'Facility',
    sortable: true,
    sortValue: (c) => c.item.facility_name,
    render: (c) => c.item.facility_name,
  },
  {
    key: 'quantity',
    header: 'Stock',
    align: 'right',
    sortable: true,
    sortValue: (c) => c.item.total_quantity,
    render: (c) => `${c.item.total_quantity} ${c.item.unit}`,
  },
  {
    key: 'cover',
    header: 'Days of Cover',
    align: 'right',
    sortable: true,
    sortValue: (c) => c.daysOfCover,
    render: (c) => (c.daysOfCover !== null ? `${c.daysOfCover} days` : 'No demand'),
  },
  {
    key: 'earliestExpiry',
    header: 'Earliest Expiry',
    sortable: true,
    sortValue: (c) => c.item.earliest_expiry_date,
    render: (c) => c.item.earliest_expiry_date ?? 'N/A',
  },
  {
    key: 'risk',
    header: 'Risk',
    sortable: true,
    sortValue: (c) => c.riskLevel,
    render: (c) => <RiskBadge level={c.riskLevel} />,
  },
];

interface InventoryUploadAlertsProps {
  uploadSuccess: UploadInventoryResponse | null;
  uploadError: string | null;
  onRetryUpload: () => void;
}

export function InventoryUploadAlerts({
  uploadSuccess,
  uploadError,
  onRetryUpload,
}: InventoryUploadAlertsProps) {
  return (
    <>
      {uploadSuccess ? (
        <div className="upload-banner" role="status">
          <strong>{uploadSuccess.filename}</strong> uploaded successfully:{' '}
          {uploadSuccess.rows_accepted} rows accepted across{' '}
          {uploadSuccess.facilities_count} facilities and{' '}
          {uploadSuccess.medicines_count} medicines ({uploadSuccess.total_units} total
          units).
        </div>
      ) : null}

      {uploadError ? (
        <ErrorState
          title="CSV upload failed"
          message={uploadError}
          onRetry={onRetryUpload}
          retryLabel="Select another CSV"
        />
      ) : null}
    </>
  );
}

