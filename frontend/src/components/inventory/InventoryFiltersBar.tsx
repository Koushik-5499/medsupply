import type { Facility, RiskLevel } from '../../types';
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

function FilterSelect({
  id,
  label,
  value,
  options,
  defaultLabel,
  onChange,
}: Readonly<{
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  defaultLabel: string;
  onChange: (value: string) => void;
}>) {
  return (
    <div className="field-group">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <select
        id={id}
        className="field-control"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      >
        <option value="all">{defaultLabel}</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

const RISK_FILTER_OPTIONS = [
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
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
      <FilterSelect
        id="inv-facility-filter"
        label="Facility"
        value={facilityFilter}
        defaultLabel="All facilities"
        options={facilities.map((f) => ({ value: f.facility_id, label: f.name }))}
        onChange={onFacilityChange}
      />
      <FilterSelect
        id="inv-medicine-filter"
        label="Medicine"
        value={medicineFilter}
        defaultLabel="All medicines"
        options={medicineOptions.map((m) => ({ value: m.id, label: m.name }))}
        onChange={onMedicineChange}
      />
      <FilterSelect
        id="inv-risk-filter"
        label="Risk level"
        value={riskFilter}
        defaultLabel="All risk levels"
        options={RISK_FILTER_OPTIONS}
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
