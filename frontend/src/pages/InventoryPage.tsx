import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { apiClient, useApiQuery } from '../api';
import {
  DataTable,
  EmptyState,
  ErrorState,
  PageErrorView,
  PageFrame,
  RiskBadge,
  Skeleton,
  type DataTableColumn,
} from '../components';
import { UploadIcon } from '../components/Icons';
import { InventoryBatchDrawer } from '../components/inventory/InventoryBatchDrawer';
import { InventoryFiltersBar } from '../components/inventory/InventoryFiltersBar';
import { InventoryMatrixTable } from '../components/inventory/InventoryMatrixTable';
import {
  classifyMatrixCell,
  matchesCellSearch,
  type EnrichedCell,
  type InventoryBundle,
  type MedicineOption,
} from '../components/inventory/inventoryHelpers';
import { useAppState } from '../context/AppStateContext';
import { fetchScenarioCoreBundle } from '../utils/supplyFormatting';
import type { ForecastItem, RiskLevel, UploadInventoryResponse } from '../types';

const FLAT_TABLE_COLUMNS: DataTableColumn<EnrichedCell>[] = [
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

interface InventoryFilterState {
  scenario: string;
  facilityFilter: string;
  medicineFilter: string;
  riskFilter: 'all' | RiskLevel;
  searchQuery: string;
  selectedCellKey: string | null;
}

function createDefaultFilters(scenario: string): InventoryFilterState {
  return {
    scenario,
    facilityFilter: 'all',
    medicineFilter: 'all',
    riskFilter: 'all',
    searchQuery: '',
    selectedCellKey: null,
  };
}

export function InventoryPage() {
  const { scenario, setScenario } = useAppState();
  const [filterState, setFilterState] = useState<InventoryFilterState>(() =>
    createDefaultFilters(scenario)
  );

  const activeFilters =
    filterState.scenario === scenario ? filterState : createDefaultFilters(scenario);
  const { facilityFilter, medicineFilter, riskFilter, searchQuery, selectedCellKey } =
    activeFilters;

  const updateFilters = (patch: Partial<Omit<InventoryFilterState, 'scenario'>>) => {
    setFilterState((prev) => ({
      ...(prev.scenario === scenario ? prev : createDefaultFilters(scenario)),
      ...patch,
    }));
  };

  const [isUploading, setIsUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<UploadInventoryResponse | null>(
    null
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNonce, setUploadNonce] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const batchDrawerRef = useRef<HTMLElement>(null);
  const lastCellBtnRef = useRef<HTMLElement | null>(null);

  const { data, isLoading, error, retry } = useApiQuery<InventoryBundle>(
    (signal) => fetchScenarioCoreBundle(scenario, signal),
    [scenario, uploadNonce]
  );

  const enrichedMap = useMemo(() => {
    const map = new Map<string, EnrichedCell>();
    if (!data) return map;

    const fcIndex = new Map<string, ForecastItem>();
    for (const fc of data.forecast.forecasts) {
      fcIndex.set(`${fc.facility_id}::${fc.medicine_id}`, fc);
    }
    for (const item of data.inventory.items) {
      const key = `${item.facility_id}::${item.medicine_id}`;
      map.set(key, classifyMatrixCell(item, fcIndex.get(key) ?? null));
    }
    return map;
  }, [data]);

  const allCells = useMemo(() => Array.from(enrichedMap.values()), [enrichedMap]);

  const medicineOptions = useMemo(() => {
    if (!data) return [];
    const seen = new Map<string, MedicineOption>();
    for (const item of data.inventory.items) {
      if (!seen.has(item.medicine_id)) {
        seen.set(item.medicine_id, {
          id: item.medicine_id,
          name: item.medicine_name,
          generic: item.generic_name,
          coldChain: item.cold_chain_required,
        });
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.id.localeCompare(b.id));
  }, [data]);

  const filteredCells = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allCells.filter(
      (cell) =>
        (facilityFilter === 'all' || cell.item.facility_id === facilityFilter) &&
        (medicineFilter === 'all' || cell.item.medicine_id === medicineFilter) &&
        (riskFilter === 'all' || cell.riskLevel === riskFilter) &&
        matchesCellSearch(cell, q)
    );
  }, [allCells, facilityFilter, medicineFilter, riskFilter, searchQuery]);

  const filteredCellKeys = useMemo(
    () =>
      new Set(filteredCells.map((c) => `${c.item.facility_id}::${c.item.medicine_id}`)),
    [filteredCells]
  );

  const visibleFacilities = useMemo(() => {
    if (!data) return [];
    return data.facilities.facilities.filter(
      (fac) =>
        (facilityFilter === 'all' || fac.facility_id === facilityFilter) &&
        medicineOptions.some((med) =>
          filteredCellKeys.has(`${fac.facility_id}::${med.id}`)
        )
    );
  }, [data, facilityFilter, medicineOptions, filteredCellKeys]);

  const visibleMedicines = useMemo(
    () =>
      medicineOptions.filter(
        (med) =>
          (medicineFilter === 'all' || med.id === medicineFilter) &&
          visibleFacilities.some((fac) =>
            filteredCellKeys.has(`${fac.facility_id}::${med.id}`)
          )
      ),
    [medicineOptions, medicineFilter, visibleFacilities, filteredCellKeys]
  );

  const selectedCell = useMemo(
    () => (selectedCellKey ? (enrichedMap.get(selectedCellKey) ?? null) : null),
    [selectedCellKey, enrichedMap]
  );

  useEffect(() => {
    if (!selectedCell) return;
    batchDrawerRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setFilterState((prev) => ({ ...prev, selectedCellKey: null }));
        lastCellBtnRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [selectedCell]);

  const hasActiveFilters =
    facilityFilter !== 'all' ||
    medicineFilter !== 'all' ||
    riskFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const clearFilters = () =>
    updateFilters({
      facilityFilter: 'all',
      medicineFilter: 'all',
      riskFilter: 'all',
      searchQuery: '',
    });

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsUploading(true);
    setUploadError(null);
    setUploadSuccess(null);
    try {
      const response = await apiClient.uploadInventory(file, 'uploaded');
      setUploadSuccess(response);
      setScenario('uploaded');
      setUploadNonce((n) => n + 1);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Failed to upload inventory CSV.'
      );
    } finally {
      setIsUploading(false);
    }
  };

  const liveAnnouncement = useMemo(() => {
    if (isUploading) return 'Uploading inventory CSV file.';
    if (uploadError) return `CSV upload error: ${uploadError}`;
    if (uploadSuccess) {
      return `Uploaded ${uploadSuccess.filename}: ${uploadSuccess.rows_accepted} rows accepted across ${uploadSuccess.facilities_count} facilities.`;
    }
    if (selectedCell) {
      return `Selected ${selectedCell.item.medicine_name} at ${selectedCell.item.facility_name}: ${selectedCell.item.batches.length} batch records displayed.`;
    }
    if (!isLoading && data) {
      return `Showing ${filteredCells.length} inventory records across ${visibleFacilities.length} facilities.`;
    }
    return '';
  }, [
    isUploading,
    uploadError,
    uploadSuccess,
    selectedCell,
    isLoading,
    data,
    filteredCells.length,
    visibleFacilities.length,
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
            onChange={handleFileChange}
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
          onRetry={() => {
            setUploadError(null);
            fileInputRef.current?.click();
          }}
          retryLabel="Select another CSV"
        />
      ) : null}

      <InventoryFiltersBar
        facilities={data?.facilities.facilities ?? []}
        medicineOptions={medicineOptions}
        facilityFilter={facilityFilter}
        medicineFilter={medicineFilter}
        riskFilter={riskFilter}
        searchQuery={searchQuery}
        hasActiveFilters={hasActiveFilters}
        onFacilityChange={(value) => updateFilters({ facilityFilter: value })}
        onMedicineChange={(value) => updateFilters({ medicineFilter: value })}
        onRiskChange={(value) => updateFilters({ riskFilter: value })}
        onSearchChange={(value) => updateFilters({ searchQuery: value })}
        onClearFilters={clearFilters}
      />

      {!data ? (
        <div className="panel-card">
          <Skeleton lines={5} height="2.25rem" label="Loading inventory matrix" />
        </div>
      ) : filteredCells.length === 0 ? (
        <EmptyState
          title="No inventory matches current filters"
          description="Try clearing the search query or widening the facility, medicine, or risk filters."
          action={
            hasActiveFilters ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={clearFilters}
              >
                Reset filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <InventoryMatrixTable
            scenario={scenario}
            visibleFacilities={visibleFacilities}
            visibleMedicines={visibleMedicines}
            enrichedMap={enrichedMap}
            filteredCellKeys={filteredCellKeys}
            selectedCellKey={selectedCellKey}
            lastCellBtnRef={lastCellBtnRef}
            onSelectCell={(nextKey) => updateFilters({ selectedCellKey: nextKey })}
          />

          {selectedCell ? (
            <InventoryBatchDrawer
              selectedCell={selectedCell}
              drawerRef={batchDrawerRef}
              onClose={() => {
                updateFilters({ selectedCellKey: null });
                lastCellBtnRef.current?.focus({ preventScroll: true });
              }}
            />
          ) : null}

          <DataTable
            caption="Filtered Inventory Records"
            captionSubtitle={`${filteredCells.length} facility-medicine records matching current filters`}
            columns={FLAT_TABLE_COLUMNS}
            rows={filteredCells}
            getRowKey={(c) => `${c.item.facility_id}::${c.item.medicine_id}`}
            initialSort={{ key: 'cover', direction: 'asc' }}
          />
        </>
      )}
    </PageFrame>
  );
}
