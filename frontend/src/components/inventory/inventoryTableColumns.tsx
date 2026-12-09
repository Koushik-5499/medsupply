import type { RefObject } from 'react';
import type { Facility, UploadInventoryResponse } from '../../types';
import { DataTable, EmptyState, ErrorState, RiskBadge, Skeleton, type DataTableColumn } from '../index';
import { InventoryBatchDrawer } from './InventoryBatchDrawer';
import { InventoryMatrixTable } from './InventoryMatrixTable';
import type { EnrichedCell, MedicineOption } from './inventoryHelpers';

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

export function InventoryUploadAlerts({
  uploadSuccess,
  uploadError,
  onRetryUpload,
}: Readonly<{
  uploadSuccess: UploadInventoryResponse | null;
  uploadError: string | null;
  onRetryUpload: () => void;
}>) {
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

export function InventoryContentBody({
  hasData,
  scenario,
  visibleFacilities,
  visibleMedicines,
  enrichedMap,
  filteredCells,
  filteredCellKeys,
  selectedCellKey,
  selectedCell,
  hasActiveFilters,
  batchDrawerRef,
  lastCellBtnRef,
  onClearFilters,
  onSelectCell,
}: Readonly<{
  hasData: boolean;
  scenario: string;
  visibleFacilities: Facility[];
  visibleMedicines: MedicineOption[];
  enrichedMap: Map<string, EnrichedCell>;
  filteredCells: EnrichedCell[];
  filteredCellKeys: Set<string>;
  selectedCellKey: string | null;
  selectedCell: EnrichedCell | null;
  hasActiveFilters: boolean;
  batchDrawerRef: RefObject<HTMLElement | null>;
  lastCellBtnRef: RefObject<HTMLElement | null>;
  onClearFilters: () => void;
  onSelectCell: (nextKey: string | null) => void;
}>) {
  if (!hasData) {
    return (
      <div className="panel-card">
        <Skeleton lines={5} height="2.25rem" label="Loading inventory matrix" />
      </div>
    );
  }
  if (filteredCells.length === 0) {
    return (
      <EmptyState
        title="No inventory matches current filters"
        description="Try clearing the search query or widening the facility, medicine, or risk filters."
        action={
          hasActiveFilters ? (
            <button type="button" className="btn btn-secondary" onClick={onClearFilters}>
              Reset filters
            </button>
          ) : undefined
        }
      />
    );
  }
  return (
    <>
      <InventoryMatrixTable
        scenario={scenario}
        visibleFacilities={visibleFacilities}
        visibleMedicines={visibleMedicines}
        enrichedMap={enrichedMap}
        filteredCellKeys={filteredCellKeys}
        selectedCellKey={selectedCellKey}
        lastCellBtnRef={lastCellBtnRef}
        onSelectCell={onSelectCell}
      />
      {selectedCell ? (
        <InventoryBatchDrawer
          selectedCell={selectedCell}
          drawerRef={batchDrawerRef}
          onClose={() => {
            onSelectCell(null);
            lastCellBtnRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
      <DataTable
        caption="Filtered Inventory Records"
        captionSubtitle={`${filteredCells.length} facility-medicine records matching current filters`}
        columns={INVENTORY_FLAT_COLUMNS}
        rows={filteredCells}
        getRowKey={(c) => `${c.item.facility_id}::${c.item.medicine_id}`}
        initialSort={{ key: 'cover', direction: 'asc' }}
      />
    </>
  );
}
