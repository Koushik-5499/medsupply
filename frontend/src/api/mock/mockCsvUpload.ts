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
  MockApiError,
  addDays,
  cloneDataset,
  diffDays,
  riskFromDays,
  summarizeForecasts,
} from './mockHelpers';

const REQUIRED_CSV_COLUMNS = [
  'facility_id',
  'medicine_id',
  'batch_id',
  'quantity',
  'expiry_date',
] as const;

function parseValidatedCsvHeader(lines: string[]): string[] {
  if (lines.length < 2) {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_CSV_FORMAT',
        message:
          'Uploaded CSV must contain a header row and at least one inventory record.',
        details: { missing_columns: [], row_errors: [] },
      },
    });
  }
  const headers = lines[0].split(',').map((h) => h.trim());
  const missing = REQUIRED_CSV_COLUMNS.filter((col) => !headers.includes(col));
  if (missing.length > 0) {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_CSV_FORMAT',
        message: `Uploaded CSV is missing required column(s): ${missing.join(', ')}.`,
        details: { missing_columns: missing, row_errors: [] },
      },
    });
  }
  return headers;
}

function parseValidatedCsvRow(
  line: string,
  rowNumber: number,
  headers: string[]
): { row: Record<string, string>; qty: number } {
  const cols = line.split(',').map((c) => c.trim());
  const row = Object.fromEntries(headers.map((h, idx) => [h, cols[idx] ?? '']));
  const qty = Number(row.quantity);

  if (!row.facility_id || !row.medicine_id || !row.batch_id) {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_CSV_FORMAT',
        message: `Missing required identifier at row ${rowNumber}.`,
        details: { row: rowNumber },
      },
    });
  }
  if (!Number.isInteger(qty) || qty < 0) {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_CSV_FORMAT',
        message: `Invalid quantity '${row.quantity}' at row ${rowNumber}. Expected a non-negative integer.`,
        details: { row: rowNumber, column: 'quantity' },
      },
    });
  }

  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(row.expiry_date)
    ? new Date(`${row.expiry_date}T00:00:00Z`)
    : null;
  if (
    !parsedDate ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== row.expiry_date
  ) {
    throw new MockApiError(422, {
      error: {
        code: 'INVALID_CSV_FORMAT',
        message: `Invalid expiry_date '${row.expiry_date}' at row ${rowNumber}. Expected valid YYYY-MM-DD.`,
        details: { row: rowNumber, column: 'expiry_date' },
      },
    });
  }

  return { row, qty };
}

function buildUploadedForecasts(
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
      consumption_trend: prev?.consumption_trend ?? ('stable' as const),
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

function buildUploadedFacilities(
  items: InventoryItem[],
  forecasts: ForecastItem[],
  facIndex: Record<string, Facility>
): Facility[] {
  const uniqueFacilities = Array.from(new Set(items.map((x) => x.facility_id)));
  return uniqueFacilities.map((fid, idx) => {
    const known = facIndex[fid];
    const totalStock = items
      .filter((item) => item.facility_id === fid)
      .reduce((s, x) => s + x.total_quantity, 0);
    const facCritical = forecasts.filter(
      (fc) => fc.facility_id === fid && fc.risk_level === 'critical'
    ).length;
    return known
      ? { ...known, total_stock_units: totalStock, critical_alerts: facCritical }
      : {
          facility_id: fid,
          name: fid,
          facility_type: 'clinic' as const,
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

export async function parseAndStoreUploadedCsv(
  file: File,
  scenarioName: ScenarioId,
  store: Partial<Record<ScenarioId, ScenarioDataset>>
): Promise<UploadInventoryResponse> {
  const text = await file.text();
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const headers = parseValidatedCsvHeader(lines);

  const allBaseFacilities = [
    ...BASE_FIXTURES.challenge.facilities.facilities,
    ...BASE_FIXTURES.extended.facilities.facilities,
  ];
  const allBaseItems = [
    ...BASE_FIXTURES.challenge.inventory.items,
    ...BASE_FIXTURES.extended.inventory.items,
  ];
  const allBaseForecasts = [
    ...BASE_FIXTURES.challenge.forecast.forecasts,
    ...BASE_FIXTURES.extended.forecast.forecasts,
  ];

  const base = cloneDataset(BASE_FIXTURES.challenge);
  const facIndex = Object.fromEntries(allBaseFacilities.map((f) => [f.facility_id, f]));
  const itemMeta = new Map(allBaseItems.map((item) => [item.medicine_id, item]));
  const forecastMeta = new Map(
    allBaseForecasts.map((fc) => [`${fc.facility_id}::${fc.medicine_id}`, fc])
  );

  const grouped = new Map<string, InventoryItem>();
  const warnings: string[] = [];
  let totalUnits = 0;
  let accepted = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const { row, qty } = parseValidatedCsvRow(lines[i], i + 1, headers);
    const key = `${row.facility_id}::${row.medicine_id}`;
    const medMeta = itemMeta.get(row.medicine_id);
    if (!facIndex[row.facility_id] || !medMeta) {
      warnings.push(
        `Row ${i + 1}: using fallback metadata for ${row.facility_id}/${row.medicine_id}.`
      );
    }

    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        facility_id: row.facility_id,
        facility_name: facIndex[row.facility_id]?.name ?? row.facility_id,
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
      grouped.set(key, entry);
    }
    entry.batches.push({
      batch_id: row.batch_id,
      quantity: qty,
      expiry_date: row.expiry_date,
      days_to_expiry: diffDays(row.expiry_date, base.as_of_date),
      received_date: row.received_date || base.as_of_date,
    });
    entry.batches.sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
    entry.total_quantity += qty;
    entry.earliest_expiry_date = entry.batches[0]?.expiry_date ?? null;
    totalUnits += qty;
    accepted += 1;
  }

  const uploadedItems = Array.from(grouped.values());
  const uploadedForecasts = buildUploadedForecasts(
    uploadedItems,
    forecastMeta,
    base.as_of_date
  );
  const uploadedFacilities = buildUploadedFacilities(
    uploadedItems,
    uploadedForecasts,
    facIndex
  );

  base.scenario = scenarioName;
  base.facilities = {
    scenario: scenarioName,
    as_of_date: base.as_of_date,
    count: uploadedFacilities.length,
    facilities: uploadedFacilities,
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
    summary: summarizeForecasts(uploadedForecasts),
    forecasts: uploadedForecasts,
  };
  store[scenarioName] = base;

  return {
    scenario: scenarioName,
    filename: file.name,
    rows_processed: lines.length - 1,
    rows_accepted: accepted,
    rows_rejected: 0,
    facilities_count: uploadedFacilities.length,
    medicines_count: new Set(uploadedItems.map((x) => x.medicine_id)).size,
    total_units: totalUnits,
    warnings,
    uploaded_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}
