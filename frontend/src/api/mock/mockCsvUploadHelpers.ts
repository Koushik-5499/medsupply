import type {
  Facility,
  ForecastItem,
  InventoryItem,
  ScenarioDataset,
  ScenarioId,
  UploadInventoryResponse,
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

export function buildUploadedForecasts(
  items: InventoryItem[],
  forecastMeta: Map<string, ForecastItem>,
  asOfDate: string
): ForecastItem[] {
  return items.map((item) => {
    const prev = forecastMeta.get(`${item.facility_id}::${item.medicine_id}`);
    const avgDaily = prev?.avg_daily_consumption ?? 1.5;
    let daysToStockout: number | null = null;
    if (item.total_quantity <= 0) {
      daysToStockout = 0;
    } else if (avgDaily > 0) {
      daysToStockout = Number((item.total_quantity / avgDaily).toFixed(1));
    }
    return {
      facility_id: item.facility_id,
      facility_name: item.facility_name,
      medicine_id: item.medicine_id,
      medicine_name: item.medicine_name,
      current_stock: item.total_quantity,
      avg_daily_consumption: avgDaily,
      recent_14d_avg: prev?.recent_14d_avg ?? avgDaily,
      consumption_trend: prev?.consumption_trend ?? 'stable',
      days_to_stockout: daysToStockout,
      predicted_stockout_date:
        daysToStockout !== null ? addDays(asOfDate, Math.floor(daysToStockout)) : null,
      risk_level: riskFromDays(daysToStockout),
      confidence: prev?.confidence ?? 0.85,
      history_days_used: prev?.history_days_used ?? 60,
      projected_consumption_30d: Math.ceil(avgDaily * 30),
    };
  });
}

export function buildUploadedFacilities(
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

export function createGroupedInventoryItem(
  row: Record<string, string>,
  indexes: CsvMetadataIndexes
): InventoryItem {
  const facility = indexes.facIndex.get(row.facility_id);
  const medMeta = indexes.itemMeta.get(row.medicine_id);
  return {
    facility_id: row.facility_id,
    facility_name: facility?.name ?? row.facility_id,
    medicine_id: row.medicine_id,
    medicine_name: medMeta?.medicine_name ?? row.medicine_id,
    generic_name: medMeta?.generic_name ?? row.medicine_id,
    category: medMeta?.category ?? 'Essential Medicine',
    unit: medMeta?.unit ?? 'units',
    cold_chain_required: medMeta?.cold_chain_required ?? false,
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

export function buildUploadResponseSummary(args: {
  scenarioName: ScenarioId;
  filename: string;
  rowsProcessed: number;
  accepted: number;
  facilitiesCount: number;
  items: InventoryItem[];
  totalUnits: number;
  warnings: string[];
}): UploadInventoryResponse {
  return {
    scenario: args.scenarioName,
    filename: args.filename,
    rows_processed: args.rowsProcessed,
    rows_accepted: args.accepted,
    rows_rejected: 0,
    facilities_count: args.facilitiesCount,
    medicines_count: new Set(args.items.map((x) => x.medicine_id)).size,
    total_units: args.totalUnits,
    warnings: args.warnings,
    uploaded_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}

