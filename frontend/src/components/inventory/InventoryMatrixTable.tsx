import type { RefObject } from 'react';
import type { Facility } from '../../types';
import {
  CriticalRiskIcon,
  HighRiskIcon,
  LowRiskIcon,
  MediumRiskIcon,
  SnowflakeIcon,
} from '../Icons';
import type { EnrichedCell, MedicineOption } from './inventoryHelpers';

function CellStatusIcon({ kind }: Readonly<{ kind: EnrichedCell['cellKind'] }>) {
  if (kind === 'low') return <CriticalRiskIcon />;
  if (kind === 'high-risk') return <HighRiskIcon />;
  if (kind === 'surplus') return <LowRiskIcon />;
  return <MediumRiskIcon />;
}

function MatrixRowHeader({ med }: Readonly<{ med: MedicineOption }>) {
  return (
    <th scope="row">
      <span className="matrix-med-name">
        {med.name}{' '}
        {med.coldChain ? (
          <span
            className="matrix-med-sub"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <SnowflakeIcon /> Cold-chain
          </span>
        ) : null}
      </span>
      <span className="matrix-med-sub">
        {med.id} · {med.generic}
      </span>
    </th>
  );
}

function MatrixCellButton({
  medName,
  facName,
  cell,
  cellKey,
  isSelected,
  lastCellBtnRef,
  onSelectCell,
}: Readonly<{
  medName: string;
  facName: string;
  cell: EnrichedCell;
  cellKey: string;
  isSelected: boolean;
  lastCellBtnRef: RefObject<HTMLElement | null>;
  onSelectCell: (nextKey: string | null) => void;
}>) {
  const batchWord = cell.item.batches.length === 1 ? 'batch' : 'batches';
  const coverText =
    cell.daysOfCover !== null ? `${cell.daysOfCover}d cover` : 'Stable';

  return (
    <button
      type="button"
      className={`matrix-cell-btn matrix-cell-btn--${cell.cellKind}`}
      aria-pressed={isSelected}
      onClick={(event) => {
        lastCellBtnRef.current = event.currentTarget;
        onSelectCell(isSelected ? null : cellKey);
      }}
    >
      <span className="sr-only">{`${medName} at ${facName}: `}</span>
      <div className="matrix-cell-top">
        <span className="matrix-cell-qty">{cell.item.total_quantity}</span>
        <span className="sr-only">{` ${cell.item.unit}, `}</span>
        <span className={`matrix-cell-tag matrix-cell-tag--${cell.cellKind}`}>
          <CellStatusIcon kind={cell.cellKind} />
          <span>{cell.statusLabel}</span>
        </span>
      </div>
      <span className="matrix-cell-meta">
        <span className="sr-only">{', '}</span>
        {coverText} · {cell.item.batches.length} {batchWord}
      </span>
      <span className="sr-only">. Inspect batches.</span>
    </button>
  );
}

interface InventoryMatrixTableProps {
  scenario: string;
  visibleFacilities: Facility[];
  visibleMedicines: MedicineOption[];
  enrichedMap: Map<string, EnrichedCell>;
  filteredCellKeys: Set<string>;
  selectedCellKey: string | null;
  lastCellBtnRef: RefObject<HTMLElement | null>;
  onSelectCell: (nextKey: string | null) => void;
}

function MatrixBodyRow({
  med,
  visibleFacilities,
  enrichedMap,
  filteredCellKeys,
  selectedCellKey,
  lastCellBtnRef,
  onSelectCell,
}: Readonly<{
  med: MedicineOption;
  visibleFacilities: Facility[];
  enrichedMap: Map<string, EnrichedCell>;
  filteredCellKeys: Set<string>;
  selectedCellKey: string | null;
  lastCellBtnRef: RefObject<HTMLElement | null>;
  onSelectCell: (nextKey: string | null) => void;
}>) {
  return (
    <tr>
      <MatrixRowHeader med={med} />
      {visibleFacilities.map((fac) => {
        const key = `${fac.facility_id}::${med.id}`;
        const cell = enrichedMap.get(key);
        if (!cell || !filteredCellKeys.has(key)) {
          const fallback = med.coldChain && !fac.cold_chain ? 'No cold-chain' : '—';
          return (
            <td key={key}>
              <span className="matrix-cell-na">{fallback}</span>
            </td>
          );
        }
        return (
          <td key={key}>
            <MatrixCellButton
              medName={med.name}
              facName={fac.name}
              cell={cell}
              cellKey={key}
              isSelected={selectedCellKey === key}
              lastCellBtnRef={lastCellBtnRef}
              onSelectCell={onSelectCell}
            />
          </td>
        );
      })}
    </tr>
  );
}

export function InventoryMatrixTable({
  scenario,
  visibleFacilities,
  visibleMedicines,
  enrichedMap,
  filteredCellKeys,
  selectedCellKey,
  lastCellBtnRef,
  onSelectCell,
}: Readonly<InventoryMatrixTableProps>) {
  return (
    <div
      className="matrix-table-wrapper"
      role="region"
      aria-label="Facility by Medicine inventory matrix"
    >
      <table className="matrix-table">
        <caption>
          Facility × Medicine Stock Matrix ({scenario} scenario) — click any cell to
          inspect batches and days of cover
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
            <MatrixBodyRow
              key={med.id}
              med={med}
              visibleFacilities={visibleFacilities}
              enrichedMap={enrichedMap}
              filteredCellKeys={filteredCellKeys}
              selectedCellKey={selectedCellKey}
              lastCellBtnRef={lastCellBtnRef}
              onSelectCell={onSelectCell}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
