import { useEffect, useMemo, useRef, useState } from 'react';
import {
  matchesCellSearch,
  type EnrichedCell,
  type InventoryBundle,
  type MedicineOption,
} from '../components/inventory/inventoryHelpers';
import type { RiskLevel } from '../types';

export interface InventoryFilterState {
  scenario: string;
  facilityFilter: string;
  medicineFilter: string;
  riskFilter: 'all' | RiskLevel;
  searchQuery: string;
  selectedCellKey: string | null;
}

function defaultFilters(scenario: string): InventoryFilterState {
  return {
    scenario,
    facilityFilter: 'all',
    medicineFilter: 'all',
    riskFilter: 'all',
    searchQuery: '',
    selectedCellKey: null,
  };
}

interface UseInventoryFiltersParams {
  scenario: string;
  data: InventoryBundle | null;
  allCells: EnrichedCell[];
  medicineOptions: MedicineOption[];
  enrichedMap: Map<string, EnrichedCell>;
}

function computeFilteredInventory(
  params: Readonly<UseInventoryFiltersParams>,
  active: InventoryFilterState
) {
  const { facilityFilter, medicineFilter, riskFilter, searchQuery } = active;
  const q = searchQuery.trim().toLowerCase();
  const filteredCells = params.allCells.filter(
    (cell) =>
      (facilityFilter === 'all' || cell.item.facility_id === facilityFilter) &&
      (medicineFilter === 'all' || cell.item.medicine_id === medicineFilter) &&
      (riskFilter === 'all' || cell.riskLevel === riskFilter) &&
      matchesCellSearch(cell, q)
  );
  const filteredCellKeys = new Set(
    filteredCells.map((c) => `${c.item.facility_id}::${c.item.medicine_id}`)
  );
  const visibleFacilities = (params.data?.facilities.facilities ?? []).filter(
    (fac) =>
      (facilityFilter === 'all' || fac.facility_id === facilityFilter) &&
      params.medicineOptions.some((med) =>
        filteredCellKeys.has(`${fac.facility_id}::${med.id}`)
      )
  );
  const visibleMedicines = params.medicineOptions.filter(
    (med) =>
      (medicineFilter === 'all' || med.id === medicineFilter) &&
      visibleFacilities.some((fac) =>
        filteredCellKeys.has(`${fac.facility_id}::${med.id}`)
      )
  );
  return { filteredCells, filteredCellKeys, visibleFacilities, visibleMedicines };
}

function useBatchDrawerFocus(
  selectedCell: EnrichedCell | null,
  onClearSelected: () => void
) {
  const batchDrawerRef = useRef<HTMLElement>(null);
  const lastCellBtnRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!selectedCell) return;
    batchDrawerRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClearSelected();
      lastCellBtnRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [selectedCell, onClearSelected]);

  return { batchDrawerRef, lastCellBtnRef };
}

function hasActiveInventoryFilters(active: InventoryFilterState): boolean {
  return (
    active.facilityFilter !== 'all' ||
    active.medicineFilter !== 'all' ||
    active.riskFilter !== 'all' ||
    active.searchQuery.trim().length > 0
  );
}

export function useInventoryFilters(params: Readonly<UseInventoryFiltersParams>) {
  const { scenario, enrichedMap } = params;
  const [filterState, setFilterState] = useState<InventoryFilterState>(() =>
    defaultFilters(scenario)
  );
  const active =
    filterState.scenario === scenario ? filterState : defaultFilters(scenario);

  const updateFilters = (patch: Partial<Omit<InventoryFilterState, 'scenario'>>) => {
    setFilterState((prev) => ({
      ...(prev.scenario === scenario ? prev : defaultFilters(scenario)),
      ...patch,
    }));
  };

  const view = useMemo(
    () => computeFilteredInventory(params, active),
    [params, active]
  );
  const selectedCell = useMemo(
    () =>
      active.selectedCellKey ? (enrichedMap.get(active.selectedCellKey) ?? null) : null,
    [active.selectedCellKey, enrichedMap]
  );
  const clearSelected = useMemo(
    () => () => {
      setFilterState((prev) => ({ ...prev, selectedCellKey: null }));
    },
    []
  );
  const { batchDrawerRef, lastCellBtnRef } = useBatchDrawerFocus(
    selectedCell,
    clearSelected
  );

  return {
    activeFilters: active,
    hasActiveFilters: hasActiveInventoryFilters(active),
    updateFilters,
    clearFilters: () => {
      updateFilters({
        facilityFilter: 'all',
        medicineFilter: 'all',
        riskFilter: 'all',
        searchQuery: '',
      });
    },
    ...view,
    selectedCell,
    batchDrawerRef,
    lastCellBtnRef,
  };
}

