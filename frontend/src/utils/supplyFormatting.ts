import { apiClient } from '../api';
import type {
  FacilitiesResponse,
  ForecastResponse,
  InventoryResponse,
  RiskLevel,
  ScenarioId,
} from '../types';

export interface NamedOption {
  id: string;
  name: string;
}

export interface ScenarioCoreBundle {
  facilities: FacilitiesResponse;
  inventory: InventoryResponse;
  forecast: ForecastResponse;
}

/** Map remaining days until expiry to the matching UI risk severity tier. */
export function getExpiryRiskLevel(daysToExpiry: number): RiskLevel {
  if (daysToExpiry <= 7) return 'critical';
  if (daysToExpiry <= 15) return 'high';
  if (daysToExpiry <= 30) return 'medium';
  return 'low';
}

/** Build sorted deduplicated `{ id, name }` select options from any item list. */
export function collectNamedOptions<T>(
  items: T[],
  getId: (item: T) => string,
  getName: (item: T) => string
): NamedOption[] {
  const seen = new Map<string, string>();
  for (const item of items) {
    const id = getId(item);
    if (!seen.has(id)) {
      seen.set(id, getName(item));
    }
  }
  return Array.from(seen.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Fetch facilities, inventory, and forecasts in parallel for a scenario. */
export async function fetchScenarioCoreBundle(
  scenario: ScenarioId,
  signal?: AbortSignal
): Promise<ScenarioCoreBundle> {
  const [facilities, inventory, forecast] = await Promise.all([
    apiClient.getFacilities(scenario, { signal }),
    apiClient.getInventory({ scenario }, { signal }),
    apiClient.getForecast({ scenario }, { signal }),
  ]);
  return { facilities, inventory, forecast };
}
