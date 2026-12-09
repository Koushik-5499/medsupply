import type {
  FacilitiesResponse,
  ForecastItem,
  ForecastResponse,
  InventoryItem,
  InventoryResponse,
  RiskLevel,
} from '../../types';

export interface InventoryBundle {
  facilities: FacilitiesResponse;
  inventory: InventoryResponse;
  forecast: ForecastResponse;
}

export interface EnrichedCell {
  item: InventoryItem;
  forecast: ForecastItem | null;
  riskLevel: RiskLevel;
  daysOfCover: number | null;
  cellKind: 'low' | 'high-risk' | 'surplus' | 'watch';
  statusLabel: string;
}

export interface MedicineOption {
  id: string;
  name: string;
  generic: string;
  coldChain: boolean;
}

function resolveCellStyle(
  riskLevel: RiskLevel,
  daysOfCover: number | null
): { cellKind: EnrichedCell['cellKind']; statusLabel: string } {
  if (riskLevel === 'critical') {
    return { cellKind: 'low', statusLabel: 'Low (Critical)' };
  }
  if (riskLevel === 'high') {
    return { cellKind: 'high-risk', statusLabel: 'Low' };
  }
  if (daysOfCover === null || daysOfCover >= 30) {
    return { cellKind: 'surplus', statusLabel: 'Surplus' };
  }
  return { cellKind: 'watch', statusLabel: 'Balanced' };
}

export function classifyMatrixCell(
  item: InventoryItem,
  forecast: ForecastItem | null
): EnrichedCell {
  const riskLevel = forecast?.risk_level ?? 'low';
  const daysOfCover = forecast?.days_to_stockout ?? null;
  const { cellKind, statusLabel } = resolveCellStyle(riskLevel, daysOfCover);
  return {
    item,
    forecast,
    riskLevel,
    daysOfCover,
    cellKind,
    statusLabel,
  };
}

export function matchesCellSearch(
  cell: EnrichedCell,
  normalizedQuery: string
): boolean {
  if (!normalizedQuery) return true;
  const haystacks = [
    cell.item.medicine_id,
    cell.item.medicine_name,
    cell.item.generic_name,
    cell.item.facility_id,
    cell.item.facility_name,
    ...cell.item.batches.map((b) => b.batch_id),
  ];
  return haystacks.some((h) => h.toLowerCase().includes(normalizedQuery));
}
