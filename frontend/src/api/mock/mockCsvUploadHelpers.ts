import type {
  Facility,
  ForecastItem,
  InventoryItem,
  ScenarioDataset,
  ScenarioId,
} from '../../types';
import {
  BASE_FIXTURES,
  addDays,
  diffDays,
  riskFromDays,
  summarizeForecasts,
} from './mockHelpers';

export interface CsvMetadataIndexes {
  readonly facIndex: Map<string, Facility>;
  readonly itemMeta: Map<string, InventoryItem>;
  readonly forecastMeta: Map<string, ForecastItem>;
}

export function splitCsvLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function buildCsvMetadataIndexes(): CsvMetadataIndexes {
  const allFacilities = [
    ...BASE_FIXTURES.challenge.facilities.facilities,
    ...BASE_FIXTURES.extended.facilities.facilities,
  ];
  const allItems = [
    ...BASE_FIXTURES.challenge.inventory.items,
    ...BASE_FIXTURES.extended.inventory.items,
  ];
  const allForecasts = [
    ...BASE_FIXTURES.challenge.forecast.forecasts,
    ...BASE_FIXTURES.extended.forecast.forecasts,
  ];

  return {
    facIndex: new Map(allFacilities.map((f) => [f.facility_id, f])),
    itemMeta: new Map(allItems.map((item) => [item.medicine_id, item])),
    forecastMeta: new Map(
      allForecasts.map((fc) => [`${fc.facility_id}::${fc.medicine_id}`, fc])
    ),
  };
}

function computeDaysToStockout(
  totalQuantity: number,
  avgDaily: number
): number | null {
  if (totalQuantity <= 0) return 0;
  if (avgDaily <= 0) return null;
  return Number((totalQuantity / avgDaily).toFixed(1));
}

function resolveForecastMetaDefaults(prev: ForecastItem | undefined) {
  if (prev) {
    return {
      avgDaily: prev.avg_daily_consumption,
      recent14d: prev.recent_14d_avg,
      trend: prev.consumption_trend,
      confidence: prev.confidence,
      historyDays: prev.history_days_used,
    };
  }
  return {
    avgDaily: 1.5,
    recent14d: 1.5,
    trend: 'stable' as const,
    confidence: 0.85,
    historyDays: 60,
  };
}

function toUploadedForecastItem(
  item: InventoryItem,
  forecastMeta: Map<string, ForecastItem>,
  asOfDate: string
): ForecastItem {
  const meta = resolveForecastMetaDefaults(
    forecastMeta.get(`${item.facility_id}::${item.medicine_id}`)
  );
  const daysToStockout = computeDaysToStockout(item.total_quantity, meta.avgDaily);
  const stockoutDate =
    daysToStockout !== null ? addDays(asOfDate, Math.floor(daysToStockout)) : null;

  return {
    facility_id: item.facility_id,
    facility_name: item.facility_name,
    medicine_id: item.medicine_id,
    medicine_name: item.medicine_name,
    current_stock: item.total_quantity,
    avg_daily_consumption: meta.avgDaily,
    recent_14d_avg: meta.recent14d,
    consumption_trend: meta.trend,
    days_to_stockout: daysToStockout,
    predicted_stockout_date: stockoutDate,
    risk_level: riskFromDays(daysToStockout),
    confidence: meta.confidence,
    history_days_used: meta.historyDays,
    projected_consumption_30d: Math.ceil(meta.avgDaily * 30),
  };
}

function buildUploadedForecasts(
  items: InventoryItem[],
  forecastMeta: Map<string, ForecastItem>,
  asOfDate: string
): ForecastItem[] {
  return items.map((item) => toUploadedForecastItem(item, forecastMeta, asOfDate));
}

function buildUploadedFacilities(
  items: InventoryItem[],
  forecasts: ForecastItem[],
  facIndex: Map<string, Facility>
): Facility[] {
  const uniqueFacilities = Array.from(new Set(items.map((x) => x.facility_id)));
  return uniqueFacilities.map((fid, idx) => {
    const known = facIndex.get(fid);
    const totalStock = items
      .filter((item) => item.facility_id === fid)
      .reduce((sum, item) => sum + item.total_quantity, 0);
    const facCritical = forecasts.filter(
      (fc) => fc.facility_id === fid && fc.risk_level === 'critical'
    ).length;
    if (known) {
      return { ...known, total_stock_units: totalStock, critical_alerts: facCritical };
    }
    return {
      facility_id: fid,
      name: fid,
      facility_type: 'clinic',
      region: 'Uploaded Network',
      lat: 12.95 + idx * 0.12,
      lng: 77.55 + idx * 0.14,
      cold_chain: false,
      storage_capacity_units: 1000,
      total_stock_units: totalStock,
      critical_alerts: facCritical,
      distances_km: {},
      transit_hours: {},
    };
  });
}

function resolveMedMetadata(
  medMeta: InventoryItem | undefined,
  medicineId: string
): Pick<
  InventoryItem,
  'medicine_name' | 'generic_name' | 'category' | 'unit' | 'cold_chain_required'
> {
  if (medMeta) {
    return medMeta;
  }
  return {
    medicine_name: medicineId,
    generic_name: medicineId,
    category: 'Essential Medicine',
    unit: 'units',
    cold_chain_required: false,
  };
}

export function createGroupedInventoryItem(
  row: Record<string, string>,
  indexes: CsvMetadataIndexes
): InventoryItem {
  const facility = indexes.facIndex.get(row.facility_id);
  const meta = resolveMedMetadata(indexes.itemMeta.get(row.medicine_id), row.medicine_id);
  return {
    facility_id: row.facility_id,
    facility_name: facility?.name ?? row.facility_id,
    medicine_id: row.medicine_id,
    medicine_name: meta.medicine_name,
    generic_name: meta.generic_name,
    category: meta.category,
    unit: meta.unit,
    cold_chain_required: meta.cold_chain_required,
    total_quantity: 0,
    earliest_expiry_date: null,
    batches: [],
  };
}

export function appendUploadedBatch(
  entry: InventoryItem,
  row: Record<string, string>,
  qty: number,
  asOfDate: string
): void {
  entry.batches.push({
    batch_id: row.batch_id,
    quantity: qty,
    expiry_date: row.expiry_date,
    days_to_expiry: diffDays(row.expiry_date, asOfDate),
    received_date: row.received_date || asOfDate,
  });
  entry.batches.sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
  entry.total_quantity += qty;
  entry.earliest_expiry_date = entry.batches[0]?.expiry_date ?? null;
}

export function applyUploadedDataset(
  base: ScenarioDataset,
  scenarioName: ScenarioId,
  uploadedItems: InventoryItem[],
  indexes: CsvMetadataIndexes
): { facilities: Facility[]; items: InventoryItem[] } {
  const forecasts = buildUploadedForecasts(
    uploadedItems,
    indexes.forecastMeta,
    base.as_of_date
  );
  const facilities = buildUploadedFacilities(
    uploadedItems,
    forecasts,
    indexes.facIndex
  );

  base.scenario = scenarioName;
  base.facilities = {
    scenario: scenarioName,
    as_of_date: base.as_of_date,
    count: facilities.length,
    facilities,
  };
  base.inventory = {
    scenario: scenarioName,
    as_of_date: base.as_of_date,
    count: uploadedItems.length,
    items: uploadedItems,
  };
  base.forecast = {
    scenario: scenarioName,
    as_of_date: base.as_of_date,
    window_days: 60,
    summary: summarizeForecasts(forecasts),
    forecasts,
  };
  return { facilities, items: uploadedItems };
}

