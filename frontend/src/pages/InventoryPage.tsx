import { useMemo } from 'react';
import { PageErrorView, PageFrame } from '../components';
import { UploadIcon } from '../components/Icons';
import { InventoryFiltersBar } from '../components/inventory/InventoryFiltersBar';
import {
  InventoryContentBody,
  InventoryUploadAlerts,
} from '../components/inventory/inventoryTableColumns';
import { useInventoryData } from '../hooks/useInventoryData';
import { useInventoryFilters } from '../hooks/useInventoryFilters';

export function InventoryPage() {
  const {
    data,
    isLoading,
    error,
    retry,
    scenario,
    enrichedMap,
    allCells,
    medicineOptions,
    isUploading,
    uploadSuccess,
    uploadError,
    setUploadError,
    fileInputRef,
    handleFileChange,
  } = useInventoryData();

  const filters = useInventoryFilters({
    scenario,
    data,
    allCells,
    medicineOptions,
    enrichedMap,
  });

  const liveAnnouncement = useMemo(() => {
    if (isUploading) return 'Uploading inventory CSV file.';
    if (uploadError) return `CSV upload error: ${uploadError}`;
    if (uploadSuccess) {
      return `Uploaded ${uploadSuccess.filename}: ${uploadSuccess.rows_accepted} rows accepted across ${uploadSuccess.facilities_count} facilities.`;
    }
    if (filters.selectedCell) {
      return `Selected ${filters.selectedCell.item.medicine_name} at ${filters.selectedCell.item.facility_name}: ${filters.selectedCell.item.batches.length} batch records displayed.`;
    }
    if (!isLoading && data) {
      return `Showing ${filters.filteredCells.length} inventory records across ${filters.visibleFacilities.length} facilities.`;
    }
    return '';
  }, [
    isUploading,
    uploadError,
    uploadSuccess,
    filters.selectedCell,
    filters.filteredCells.length,
    filters.visibleFacilities.length,
    isLoading,
    data,
  ]);

  if (error) {
    return (
      <PageErrorView
        pageTitle="Inventory Matrix & Batch Explorer"
        errorTitle="Unable to load inventory"
        message={error.message}
        onRetry={retry}
        liveText={error.message}
      />
    );
  }

  return (
    <PageFrame
      title="Inventory Matrix & Batch Explorer"
      subtitle="Inspect Facility × Medicine stock levels, low/surplus status, FEFO batch expiries, or upload simulated inventory CSVs."
      liveText={liveAnnouncement}
      actions={
        <div className="inventory-upload-group">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            aria-label="Upload inventory CSV file"
            className="sr-only"
            onChange={(e) => {
              void handleFileChange(e);
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadIcon />
            <span>{isUploading ? 'Uploading CSV...' : 'Upload inventory CSV'}</span>
          </button>
        </div>
      }
    >
      <InventoryUploadAlerts
        uploadSuccess={uploadSuccess}
        uploadError={uploadError}
        onRetryUpload={() => {
          setUploadError(null);
          fileInputRef.current?.click();
        }}
      />

      <InventoryFiltersBar
        facilities={data?.facilities.facilities ?? []}
        medicineOptions={medicineOptions}
        facilityFilter={filters.activeFilters.facilityFilter}
        medicineFilter={filters.activeFilters.medicineFilter}
        riskFilter={filters.activeFilters.riskFilter}
        searchQuery={filters.activeFilters.searchQuery}
        hasActiveFilters={filters.hasActiveFilters}
        onFacilityChange={(v) => filters.updateFilters({ facilityFilter: v })}
        onMedicineChange={(v) => filters.updateFilters({ medicineFilter: v })}
        onRiskChange={(v) => filters.updateFilters({ riskFilter: v })}
        onSearchChange={(v) => filters.updateFilters({ searchQuery: v })}
        onClearFilters={filters.clearFilters}
      />

      <InventoryContentBody
        hasData={Boolean(data)}
        scenario={scenario}
        visibleFacilities={filters.visibleFacilities}
        visibleMedicines={filters.visibleMedicines}
        enrichedMap={enrichedMap}
        filteredCells={filters.filteredCells}
        filteredCellKeys={filters.filteredCellKeys}
        selectedCellKey={filters.activeFilters.selectedCellKey}
        selectedCell={filters.selectedCell}
        hasActiveFilters={filters.hasActiveFilters}
        batchDrawerRef={filters.batchDrawerRef}
        lastCellBtnRef={filters.lastCellBtnRef}
        onClearFilters={filters.clearFilters}
        onSelectCell={(nextKey) => filters.updateFilters({ selectedCellKey: nextKey })}
      />
    </PageFrame>
  );
}
