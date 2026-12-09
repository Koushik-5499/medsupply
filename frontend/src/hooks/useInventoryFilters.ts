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

export function useInventoryFilters({
  scenario,
  data,
  allCells,
  medicineOptions,
  enrichedMap,
}: Readonly<UseInventoryFiltersParams>) {
  const [filterState, setFilterState] = useState<InventoryFilterState>(() =>
    defaultFilters(scenario)
  );
  const batchDrawerRef = useRef<HTMLElement>(null);
  const lastCellBtnRef = useRef<HTMLElement | null>(null);

  const active =
    filterState.scenario === scenario ? filterState : defaultFilters(scenario);
  const { facilityFilter, medicineFilter, riskFilter, searchQuery, selectedCellKey } =
    active;

  const updateFilters = (patch: Partial<Omit<InventoryFilterState, 'scenario'>>) => {
    setFilterState((prev) => ({
      ...(prev.scenario === scenario ? prev : defaultFilters(scenario)),
      ...patch,
    }));
  };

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
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setFilterState((prev) => ({ ...prev, selectedCellKey: null }));
      lastCellBtnRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selectedCell]);

  const clearFilters = () =>
    updateFilters({
      facilityFilter: 'all',
      medicineFilter: 'all',
      riskFilter: 'all',
      searchQuery: '',
    });

  return {
    activeFilters: active,
    hasActiveFilters:
      facilityFilter !== 'all' ||
      medicineFilter !== 'all' ||
      riskFilter !== 'all' ||
      searchQuery.trim().length > 0,
    updateFilters,
    clearFilters,
    filteredCells,
    filteredCellKeys,
    visibleFacilities,
    visibleMedicines,
    selectedCell,
    batchDrawerRef,
    lastCellBtnRef,
  };
}

