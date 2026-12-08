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

export function InventoryFiltersBar({
  facilities,
  medicineOptions,
  facilityFilter,
  medicineFilter,
  riskFilter,
  searchQuery,
  hasActiveFilters,
  onFacilityChange,
  onMedicineChange,
  onRiskChange,
  onSearchChange,
  onClearFilters,
}: InventoryFiltersBarProps) {
  return (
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
            onChange={(e) => onFacilityChange(e.target.value)}
          >
            <option value="all">All facilities</option>
            {facilities.map((fac) => (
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
            onChange={(e) => onMedicineChange(e.target.value)}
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
            onChange={(e) => onRiskChange(e.target.value as 'all' | RiskLevel)}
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
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>

      {hasActiveFilters ? (
        <button type="button" className="btn btn-secondary" onClick={onClearFilters}>
          Clear filters
        </button>
      ) : null}
    </section>
  );
}
