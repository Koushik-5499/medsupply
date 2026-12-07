import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { apiClient, useApiQuery } from '../api';
import {
  DataTable,
  EmptyState,
  ErrorState,
  RiskBadge,
  Skeleton,
  type DataTableColumn,
} from '../components';
import {
  CloseIcon,
  CriticalRiskIcon,
  HighRiskIcon,
  LowRiskIcon,
  MediumRiskIcon,
  SnowflakeIcon,
  UploadIcon,
} from '../components/Icons';
import { useAppState } from '../context/AppStateContext';
import type {
  FacilitiesResponse,
  ForecastItem,
  ForecastResponse,
  InventoryBatch,
  InventoryItem,
  InventoryResponse,
  RiskLevel,
  UploadInventoryResponse,
} from '../types';

interface InventoryBundle {
  facilities: FacilitiesResponse;
  inventory: InventoryResponse;
  forecast: ForecastResponse;
}

interface EnrichedCell {
  item: InventoryItem;
  forecast: ForecastItem | null;
  riskLevel: RiskLevel;
  daysOfCover: number | null;
  cellKind: 'low' | 'high-risk' | 'surplus' | 'watch';
  statusLabel: string;
}

function classifyMatrixCell(
  item: InventoryItem,
  forecast: ForecastItem | null
): EnrichedCell {
  const riskLevel = forecast?.risk_level ?? 'low';
  const daysOfCover = forecast?.days_to_stockout ?? null;

  if (riskLevel === 'critical') {
    return {
      item,
      forecast,
      riskLevel,
      daysOfCover,
      cellKind: 'low',
      statusLabel: 'Low (Critical)',
    };
  }
  if (riskLevel === 'high') {
    return {
      item,
      forecast,
      riskLevel,
      daysOfCover,
      cellKind: 'high-risk',
      statusLabel: 'Low',
    };
  }
  if (daysOfCover === null || daysOfCover >= 30) {
    return {
      item,
      forecast,
      riskLevel,
      daysOfCover,
      cellKind: 'surplus',
      statusLabel: 'Surplus',
    };
  }
  return {
    item,
    forecast,
    riskLevel,
    daysOfCover,
    cellKind: 'watch',
    statusLabel: 'Balanced',
  };
}

function CellStatusIcon({ kind }: { kind: EnrichedCell['cellKind'] }) {
  if (kind === 'low') return <CriticalRiskIcon />;
  if (kind === 'high-risk') return <HighRiskIcon />;
  if (kind === 'surplus') return <LowRiskIcon />;
  return <MediumRiskIcon />;
}

const BATCH_COLUMNS: DataTableColumn<InventoryBatch>[] = [
  {
    key: 'batch_id',
    header: 'Batch ID',
    isRowHeader: true,
    sortable: true,
    sortValue: (b) => b.batch_id,
    render: (b) => <span className="mono-code">{b.batch_id}</span>,
  },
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
        level={
          b.days_to_expiry <= 7
            ? 'critical'
            : b.days_to_expiry <= 15
              ? 'high'
              : b.days_to_expiry <= 30
                ? 'medium'
                : 'low'
        }
        label={b.days_to_expiry <= 30 ? 'Expiring soon' : 'Healthy shelf life'}
      />
    ),
  },
];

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

export function InventoryPage() {
  const { scenario, setScenario } = useAppState();
  const [filterState, setFilterState] = useState<{
    scenario: string;
    facilityFilter: string;
    medicineFilter: string;
    riskFilter: 'all' | RiskLevel;
    searchQuery: string;
    selectedCellKey: string | null;
  }>({
    scenario,
    facilityFilter: 'all',
    medicineFilter: 'all',
    riskFilter: 'all',
    searchQuery: '',
    selectedCellKey: null,
  });

  const activeFilters =
    filterState.scenario === scenario
      ? filterState
      : {
          scenario,
          facilityFilter: 'all',
          medicineFilter: 'all',
          riskFilter: 'all' as const,
          searchQuery: '',
          selectedCellKey: null,
        };

  const { facilityFilter, medicineFilter, riskFilter, searchQuery, selectedCellKey } =
    activeFilters;

  const updateFilters = (patch: Partial<Omit<typeof activeFilters, 'scenario'>>) => {
    setFilterState((prev) => {
      const base =
        prev.scenario === scenario
          ? prev
          : {
              scenario,
              facilityFilter: 'all',
              medicineFilter: 'all',
              riskFilter: 'all' as const,
              searchQuery: '',
              selectedCellKey: null,
            };
      return { ...base, ...patch };
    });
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
    async (signal) => {
      const [facilities, inventory, forecast] = await Promise.all([
        apiClient.getFacilities(scenario, { signal }),
        apiClient.getInventory({ scenario }, { signal }),
        apiClient.getForecast({ scenario }, { signal }),
      ]);
      return { facilities, inventory, forecast };
    },
    [scenario, uploadNonce]
  );

  // Batch drawer keyboard focus management and Escape dismissal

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
    const seen = new Map<
      string,
      { id: string; name: string; generic: string; coldChain: boolean }
    >();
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
    return allCells.filter((cell) => {
      if (facilityFilter !== 'all' && cell.item.facility_id !== facilityFilter) {
        return false;
      }
      if (medicineFilter !== 'all' && cell.item.medicine_id !== medicineFilter) {
        return false;
      }
      if (riskFilter !== 'all' && cell.riskLevel !== riskFilter) {
        return false;
      }
      if (q) {
        const haystacks = [
          cell.item.medicine_id,
          cell.item.medicine_name,
          cell.item.generic_name,
          cell.item.facility_id,
          cell.item.facility_name,
          ...cell.item.batches.map((b) => b.batch_id),
        ];
        if (!haystacks.some((h) => h.toLowerCase().includes(q))) {
          return false;
        }
      }
      return true;
    });
  }, [allCells, facilityFilter, medicineFilter, riskFilter, searchQuery]);

  const filteredCellKeys = useMemo(
    () =>
      new Set(filteredCells.map((c) => `${c.item.facility_id}::${c.item.medicine_id}`)),
    [filteredCells]
  );

  const visibleFacilities = useMemo(() => {
    if (!data) return [];
    return data.facilities.facilities.filter((fac) => {
      if (facilityFilter !== 'all' && fac.facility_id !== facilityFilter) {
        return false;
      }
      return medicineOptions.some((med) =>
        filteredCellKeys.has(`${fac.facility_id}::${med.id}`)
      );
    });
  }, [data, facilityFilter, medicineOptions, filteredCellKeys]);

  const visibleMedicines = useMemo(() => {
    return medicineOptions.filter((med) => {
      if (medicineFilter !== 'all' && med.id !== medicineFilter) {
        return false;
      }
      return visibleFacilities.some((fac) =>
        filteredCellKeys.has(`${fac.facility_id}::${med.id}`)
      );
    });
  }, [medicineOptions, medicineFilter, visibleFacilities, filteredCellKeys]);

  const selectedCell = useMemo(() => {
    if (!selectedCellKey) return null;
    return enrichedMap.get(selectedCellKey) ?? null;
  }, [selectedCellKey, enrichedMap]);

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

  const clearFilters = () => {
    updateFilters({
      facilityFilter: 'all',
      medicineFilter: 'all',
      riskFilter: 'all',
      searchQuery: '',
    });
  };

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
      <div className="page-stack">
        <div className="sr-only" aria-live="polite">
          {error.message}
        </div>
        <h1 className="page-title">Inventory Matrix & Batch Explorer</h1>
        <ErrorState
          title="Unable to load inventory"
          message={error.message}
          onRetry={retry}
        />
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      <div className="page-header">
        <div>
          <h1 className="page-title">Inventory Matrix & Batch Explorer</h1>
          <p className="page-subtitle">
            Inspect Facility × Medicine stock levels, low/surplus status, FEFO batch
            expiries, or upload simulated inventory CSVs.
          </p>
        </div>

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
      </div>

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

      <section className="inventory-toolbar" aria-label="Inventory filters">
        <div className="inventory-filters">
          <div className="field-group">
            <label htmlFor="inv-facility-filter" className="field-label">
              Facility
            </label>
            <select
              id="inv-facility-filter"
              className="field-control"
              value={facilityFilter}
              onChange={(e) => updateFilters({ facilityFilter: e.target.value })}
            >
              <option value="all">All facilities</option>
              {data?.facilities.facilities.map((fac) => (
                <option key={fac.facility_id} value={fac.facility_id}>
                  {fac.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="inv-medicine-filter" className="field-label">
              Medicine
            </label>
            <select
              id="inv-medicine-filter"
              className="field-control"
              value={medicineFilter}
              onChange={(e) => updateFilters({ medicineFilter: e.target.value })}
            >
              <option value="all">All medicines</option>
              {medicineOptions.map((med) => (
                <option key={med.id} value={med.id}>
                  {med.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="inv-risk-filter" className="field-label">
              Risk level
            </label>
            <select
              id="inv-risk-filter"
              className="field-control"
              value={riskFilter}
              onChange={(e) =>
                updateFilters({ riskFilter: e.target.value as 'all' | RiskLevel })
              }
            >
              <option value="all">All risk levels</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div className="field-group inventory-search">
            <label htmlFor="inv-search-input" className="field-label">
              Search
            </label>
            <input
              id="inv-search-input"
              type="search"
              className="field-control"
              placeholder="Search medicine, facility, or batch ID..."
              value={searchQuery}
              onChange={(e) => updateFilters({ searchQuery: e.target.value })}
            />
          </div>
        </div>

        {hasActiveFilters ? (
          <button type="button" className="btn btn-secondary" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
      </section>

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
          <div
            className="matrix-table-wrapper"
            role="region"
            aria-label="Facility by Medicine inventory matrix"
          >
            <table className="matrix-table">
              <caption>
                Facility × Medicine Stock Matrix ({scenario} scenario) — click any cell
                to inspect batches and days of cover
              </caption>
              <thead>
                <tr>
                  <th scope="col">Medicine</th>
                  {visibleFacilities.map((fac) => (
                    <th key={fac.facility_id} scope="col">
                      {fac.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleMedicines.map((med) => (
                  <tr key={med.id}>
                    <th scope="row">
                      <span className="matrix-med-name">
                        {med.name}{' '}
                        {med.coldChain ? (
                          <span
                            className="matrix-med-sub"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            <SnowflakeIcon /> Cold-chain
                          </span>
                        ) : null}
                      </span>
                      <span className="matrix-med-sub">
                        {med.id} · {med.generic}
                      </span>
                    </th>

                    {visibleFacilities.map((fac) => {
                      const key = `${fac.facility_id}::${med.id}`;
                      const cell = enrichedMap.get(key);
                      if (!cell || !filteredCellKeys.has(key)) {
                        return (
                          <td key={key}>
                            <span className="matrix-cell-na">
                              {med.coldChain && !fac.cold_chain ? 'No cold-chain' : '—'}
                            </span>
                          </td>
                        );
                      }

                      const isSelected = selectedCellKey === key;
                      return (
                        <td key={key}>
                          <button
                            type="button"
                            className={`matrix-cell-btn matrix-cell-btn--${cell.cellKind}`}
                            aria-pressed={isSelected}
                            onClick={(event) => {
                              lastCellBtnRef.current = event.currentTarget;
                              updateFilters({
                                selectedCellKey: isSelected ? null : key,
                              });
                            }}
                          >
                            <span className="sr-only">{`${med.name} at ${fac.name}: `}</span>
                            <div className="matrix-cell-top">
                              <span className="matrix-cell-qty">
                                {cell.item.total_quantity}
                              </span>
                              <span className="sr-only">{` ${cell.item.unit}, `}</span>
                              <span
                                className={`matrix-cell-tag matrix-cell-tag--${cell.cellKind}`}
                              >
                                <CellStatusIcon kind={cell.cellKind} />
                                <span>{cell.statusLabel}</span>
                              </span>
                            </div>
                            <span className="matrix-cell-meta">
                              <span className="sr-only">{', '}</span>
                              {cell.daysOfCover !== null
                                ? `${cell.daysOfCover}d cover`
                                : 'Stable'}{' '}
                              · {cell.item.batches.length}{' '}
                              {cell.item.batches.length === 1 ? 'batch' : 'batches'}
                            </span>
                            <span className="sr-only">. Inspect batches.</span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedCell ? (
            <section
              ref={batchDrawerRef}
              tabIndex={-1}
              className="batch-detail-panel"
              aria-labelledby="batch-drawer-heading"
            >
              <div className="panel-header">
                <div>
                  <h2 id="batch-drawer-heading" className="panel-title">
                    {selectedCell.item.medicine_name} —{' '}
                    {selectedCell.item.facility_name}
                  </h2>
                  <p className="panel-description">
                    {selectedCell.item.generic_name} ({selectedCell.item.category})
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    updateFilters({ selectedCellKey: null });
                    lastCellBtnRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <CloseIcon />
                  <span>Close batch details</span>
                </button>
              </div>

              <div className="batch-detail-meta">
                <span>
                  Total Stock:{' '}
                  <strong>
                    {selectedCell.item.total_quantity} {selectedCell.item.unit}
                  </strong>
                </span>
                <span>
                  Days of Cover:{' '}
                  <strong>
                    {selectedCell.daysOfCover !== null
                      ? `${selectedCell.daysOfCover} days`
                      : 'Unlimited'}
                  </strong>
                </span>
                {selectedCell.forecast ? (
                  <>
                    <span>
                      Daily Burn:{' '}
                      <strong>{selectedCell.forecast.avg_daily_consumption}/day</strong>
                    </span>
                    <span>
                      Predicted Stockout:{' '}
                      <strong>
                        {selectedCell.forecast.predicted_stockout_date ?? 'None'}
                      </strong>
                    </span>
                  </>
                ) : null}
                <RiskBadge level={selectedCell.riskLevel} />
              </div>

              <DataTable
                caption={`Batches for ${selectedCell.item.medicine_name} at ${selectedCell.item.facility_name}`}
                columns={BATCH_COLUMNS}
                rows={selectedCell.item.batches}
                getRowKey={(b) => b.batch_id}
                initialSort={{ key: 'expiry_date', direction: 'asc' }}
              />
            </section>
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
    </div>
  );
}
