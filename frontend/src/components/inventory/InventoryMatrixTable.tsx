import type { MutableRefObject } from 'react';
import type { Facility } from '../../types';
import {
  CriticalRiskIcon,
  HighRiskIcon,
  LowRiskIcon,
  MediumRiskIcon,
  SnowflakeIcon,
} from '../Icons';
import type { EnrichedCell, MedicineOption } from './inventoryHelpers';

function CellStatusIcon({ kind }: { kind: EnrichedCell['cellKind'] }) {
  if (kind === 'low') return <CriticalRiskIcon />;
  if (kind === 'high-risk') return <HighRiskIcon />;
  if (kind === 'surplus') return <LowRiskIcon />;
  return <MediumRiskIcon />;
}

interface InventoryMatrixTableProps {
  scenario: string;
  visibleFacilities: Facility[];
  visibleMedicines: MedicineOption[];
  enrichedMap: Map<string, EnrichedCell>;
  filteredCellKeys: Set<string>;
  selectedCellKey: string | null;
  lastCellBtnRef: MutableRefObject<HTMLElement | null>;
  onSelectCell: (nextKey: string | null) => void;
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
}: InventoryMatrixTableProps) {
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
                        onSelectCell(isSelected ? null : key);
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
  );
}
