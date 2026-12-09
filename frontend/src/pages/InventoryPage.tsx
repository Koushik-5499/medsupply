import { useMemo, type ChangeEvent, type RefObject } from 'react';
import { PageErrorView, PageFrame } from '../components';
import { UploadIcon } from '../components/Icons';
import { InventoryFiltersBar } from '../components/inventory/InventoryFiltersBar';
import {
  InventoryContentBody,
  InventoryUploadAlerts,
} from '../components/inventory/inventoryTableColumns';
import { useInventoryData } from '../hooks/useInventoryData';
import { useInventoryFilters } from '../hooks/useInventoryFilters';

function buildInventoryAnnouncement(params: {
  isUploading: boolean;
  uploadError: string | null;
  uploadSuccess: ReturnType<typeof useInventoryData>['uploadSuccess'];
  selectedCell: ReturnType<typeof useInventoryFilters>['selectedCell'];
  isLoading: boolean;
  hasData: boolean;
  filteredCount: number;
  facilityCount: number;
}): string {
  if (params.isUploading) return 'Uploading inventory CSV file.';
  if (params.uploadError) return `CSV upload error: ${params.uploadError}`;
  if (params.uploadSuccess) {
    return `Uploaded ${params.uploadSuccess.filename}: ${params.uploadSuccess.rows_accepted} rows accepted across ${params.uploadSuccess.facilities_count} facilities.`;
  }
  if (params.selectedCell) {
    return `Selected ${params.selectedCell.item.medicine_name} at ${params.selectedCell.item.facility_name}: ${params.selectedCell.item.batches.length} batch records displayed.`;
  }
  if (!params.isLoading && params.hasData) {
    return `Showing ${params.filteredCount} inventory records across ${params.facilityCount} facilities.`;
  }
  return '';
}

function CsvUploadButton({
  fileInputRef,
  isUploading,
  onFileChange,
}: Readonly<{
  fileInputRef: RefObject<HTMLInputElement | null>;
  isUploading: boolean;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
}>) {
  return (
    <div className="inventory-upload-group">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        aria-label="Upload inventory CSV file"
        className="sr-only"
        onChange={(e) => {
          void onFileChange(e);
        }}
      />
      <button
        type="button"
        className="btn btn-primary"
        disabled={isUploading}
        onClick={() => {
          fileInputRef.current?.click();
        }}
      >
        <UploadIcon />
        <span>{isUploading ? 'Uploading CSV...' : 'Upload inventory CSV'}</span>
      </button>
    </div>
  );
}

interface InventoryFilterProps {
  inv: ReturnType<typeof useInventoryData>;
  filters: ReturnType<typeof useInventoryFilters>;
}

function InventoryFiltersSection({ inv, filters }: Readonly<InventoryFilterProps>) {
  return (
    <InventoryFiltersBar
      facilities={inv.data?.facilities.facilities ?? []}
      medicineOptions={inv.medicineOptions}
      facilityFilter={filters.activeFilters.facilityFilter}
      medicineFilter={filters.activeFilters.medicineFilter}
      riskFilter={filters.activeFilters.riskFilter}
      searchQuery={filters.activeFilters.searchQuery}
      hasActiveFilters={filters.hasActiveFilters}
      onFacilityChange={(v) => {
        filters.updateFilters({ facilityFilter: v });
      }}
      onMedicineChange={(v) => {
        filters.updateFilters({ medicineFilter: v });
      }}
      onRiskChange={(v) => {
        filters.updateFilters({ riskFilter: v });
      }}
      onSearchChange={(v) => {
        filters.updateFilters({ searchQuery: v });
      }}
      onClearFilters={filters.clearFilters}
    />
  );
}

function InventoryMainSection({ inv, filters }: Readonly<InventoryFilterProps>) {
  return (
    <>
      <InventoryUploadAlerts
        uploadSuccess={inv.uploadSuccess}
        uploadError={inv.uploadError}
        onRetryUpload={() => {
          inv.setUploadError(null);
          inv.fileInputRef.current?.click();
        }}
      />
      <InventoryFiltersSection inv={inv} filters={filters} />
      <InventoryContentBody
        hasData={Boolean(inv.data)}
        scenario={inv.scenario}
        visibleFacilities={filters.visibleFacilities}
        visibleMedicines={filters.visibleMedicines}
        enrichedMap={inv.enrichedMap}
        filteredCells={filters.filteredCells}
        filteredCellKeys={filters.filteredCellKeys}
        selectedCellKey={filters.activeFilters.selectedCellKey}
        selectedCell={filters.selectedCell}
        hasActiveFilters={filters.hasActiveFilters}
        batchDrawerRef={filters.batchDrawerRef}
        lastCellBtnRef={filters.lastCellBtnRef}
        onClearFilters={filters.clearFilters}
        onSelectCell={(nextKey) => {
          filters.updateFilters({ selectedCellKey: nextKey });
        }}
      />
    </>
  );
}

function useLiveInventoryAnnouncement(
  inv: ReturnType<typeof useInventoryData>,
  filters: ReturnType<typeof useInventoryFilters>
): string {
  return useMemo(
    () =>
      buildInventoryAnnouncement({
        isUploading: inv.isUploading,
        uploadError: inv.uploadError,
        uploadSuccess: inv.uploadSuccess,
        selectedCell: filters.selectedCell,
        isLoading: inv.isLoading,
        hasData: Boolean(inv.data),
        filteredCount: filters.filteredCells.length,
        facilityCount: filters.visibleFacilities.length,
      }),
    [inv, filters]
  );
}

export function InventoryPage() {
  const inv = useInventoryData();
  const filters = useInventoryFilters({
    scenario: inv.scenario,
    data: inv.data,
    allCells: inv.allCells,
    medicineOptions: inv.medicineOptions,
    enrichedMap: inv.enrichedMap,
  });
  const liveAnnouncement = useLiveInventoryAnnouncement(inv, filters);

  if (inv.error) {
    return (
      <PageErrorView
        pageTitle="Inventory Matrix & Batch Explorer"
        errorTitle="Unable to load inventory"
        message={inv.error.message}
        onRetry={inv.retry}
        liveText={inv.error.message}
      />
    );
  }
  return (
    <PageFrame
      title="Inventory Matrix & Batch Explorer"
      subtitle="Inspect Facility × Medicine stock levels, low/surplus status, FEFO batch expiries, or upload simulated inventory CSVs."
      liveText={liveAnnouncement}
      actions={
        <CsvUploadButton
          fileInputRef={inv.fileInputRef}
          isUploading={inv.isUploading}
          onFileChange={inv.handleFileChange}
        />
      }
    >
      <InventoryMainSection inv={inv} filters={filters} />
    </PageFrame>
  );
}
