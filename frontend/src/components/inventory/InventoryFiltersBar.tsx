import type { Facility, RiskLevel } from '../../types';
import { SelectField } from '../SelectField';
import type { MedicineOption } from './inventoryHelpers';

interface InventoryFiltersBarProps {
  facilities: Facility[];
  medicineOptions: MedicineOption[];
  facilityFilter: string;
  medicineFilter: string;
  riskFilter: 'all' | RiskLevel;
  searchQuery: string;
  hasActiveFilters: boolean;
  onFacilityChange: (value: string) => void;
  onMedicineChange: (value: string) => void;
  onRiskChange: (value: 'all' | RiskLevel) => void;
  onSearchChange: (value: string) => void;
  onClearFilters: () => void;
}

const RISK_FILTER_OPTIONS = [
  { id: 'critical', name: 'Critical' },
  { id: 'high', name: 'High' },
  { id: 'medium', name: 'Medium' },
  { id: 'low', name: 'Low' },
];

function InventorySearchInput({
  value,
  onChange,
}: Readonly<{ value: string; onChange: (v: string) => void }>) {
  return (
    <div className="field-group inventory-search">
      <label htmlFor="inv-search-input" className="field-label">
        Search
      </label>
      <input
        id="inv-search-input"
        type="search"
        className="field-control"
        placeholder="Search medicine, facility, or batch ID..."
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </div>
  );
}

function InventoryFilterFields({
  facilities,
  medicineOptions,
  facilityFilter,
  medicineFilter,
  riskFilter,
  searchQuery,
  onFacilityChange,
  onMedicineChange,
  onRiskChange,
  onSearchChange,
}: Readonly<
  Omit<InventoryFiltersBarProps, 'hasActiveFilters' | 'onClearFilters'>
>) {
  return (
    <div className="inventory-filters">
      <SelectField
        id="inv-facility-filter"
        label="Facility"
        value={facilityFilter}
        options={[
          { id: 'all', name: 'All facilities' },
          ...facilities.map((f) => ({ id: f.facility_id, name: f.name })),
        ]}
        onChange={onFacilityChange}
      />
      <SelectField
        id="inv-medicine-filter"
        label="Medicine"
        value={medicineFilter}
        options={[
          { id: 'all', name: 'All medicines' },
          ...medicineOptions.map((m) => ({ id: m.id, name: m.name })),
        ]}
        onChange={onMedicineChange}
      />
      <SelectField
        id="inv-risk-filter"
        label="Risk level"
        value={riskFilter}
        options={[{ id: 'all', name: 'All risk levels' }, ...RISK_FILTER_OPTIONS]}
        onChange={(val) => {
          onRiskChange(val as 'all' | RiskLevel);
        }}
      />
      <InventorySearchInput value={searchQuery} onChange={onSearchChange} />
    </div>
  );
}

export function InventoryFiltersBar(props: Readonly<InventoryFiltersBarProps>) {
  return (
    <section className="inventory-toolbar" aria-label="Inventory filters">
      <InventoryFilterFields {...props} />
      {props.hasActiveFilters ? (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={props.onClearFilters}
        >
          Clear filters
        </button>
      ) : null}
    </section>
  );
}
