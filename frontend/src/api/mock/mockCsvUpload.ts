import type {
  InventoryItem,
  ScenarioDataset,
  ScenarioId,
  UploadInventoryResponse,
} from '../../types';
import {
  appendUploadedBatch,
  applyUploadedDataset,
  buildCsvMetadataIndexes,
  createGroupedInventoryItem,
  splitCsvLines,
  type CsvMetadataIndexes,
} from './mockCsvUploadHelpers';
import { BASE_FIXTURES, MockApiError, cloneDataset } from './mockHelpers';

function buildUploadResponseSummary(args: {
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

const REQUIRED_CSV_COLUMNS = [
  'facility_id',
  'medicine_id',
  'batch_id',
  'quantity',
  'expiry_date',
] as const;

function throwCsvFormatError(
  message: string,
  details: Record<string, unknown>
): never {
  throw new MockApiError(422, {
    error: {
      code: 'INVALID_CSV_FORMAT',
      message,
      details,
    },
  });
}

function parseValidatedCsvHeader(lines: string[]): string[] {
  if (lines.length < 2) {
    throwCsvFormatError(
      'Uploaded CSV must contain a header row and at least one inventory record.',
      { missing_columns: [], row_errors: [] }
    );
  }
  const headers = lines[0].split(',').map((h) => h.trim());
  const missing = REQUIRED_CSV_COLUMNS.filter((col) => !headers.includes(col));
  if (missing.length > 0) {
    throwCsvFormatError(
      `Uploaded CSV is missing required column(s): ${missing.join(', ')}.`,
      { missing_columns: missing, row_errors: [] }
    );
  }
  return headers;
}

function validateExpiryDate(expiryDate: string, rowNumber: number): void {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(expiryDate)
    ? new Date(`${expiryDate}T00:00:00Z`)
    : null;
  if (
    !parsed ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== expiryDate
  ) {
    throwCsvFormatError(
      `Invalid expiry_date '${expiryDate}' at row ${rowNumber}. Expected valid YYYY-MM-DD.`,
      { row: rowNumber, column: 'expiry_date' }
    );
  }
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
    throwCsvFormatError(`Missing required identifier at row ${rowNumber}.`, {
      row: rowNumber,
    });
  }
  if (!Number.isInteger(qty) || qty < 0) {
    throwCsvFormatError(
      `Invalid quantity '${row.quantity}' at row ${rowNumber}. Expected a non-negative integer.`,
      { row: rowNumber, column: 'quantity' }
    );
  }
  validateExpiryDate(row.expiry_date, rowNumber);

  return { row, qty };
}

interface AggregatedCsvRows {
  readonly items: InventoryItem[];
  readonly totalUnits: number;
  readonly accepted: number;
  readonly warnings: string[];
}

function aggregateUploadedRows(
  lines: string[],
  headers: string[],
  asOfDate: string,
  indexes: CsvMetadataIndexes
): AggregatedCsvRows {
  const grouped = new Map<string, InventoryItem>();
  const warnings: string[] = [];
  let totalUnits = 0;
  let accepted = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const { row, qty } = parseValidatedCsvRow(lines[i], i + 1, headers);
    const key = `${row.facility_id}::${row.medicine_id}`;
    if (!indexes.facIndex.has(row.facility_id) || !indexes.itemMeta.has(row.medicine_id)) {
      warnings.push(
        `Row ${i + 1}: using fallback metadata for ${row.facility_id}/${row.medicine_id}.`
      );
    }

    let entry = grouped.get(key);
    if (!entry) {
      entry = createGroupedInventoryItem(row, indexes);
      grouped.set(key, entry);
    }
    appendUploadedBatch(entry, row, qty, asOfDate);
    totalUnits += qty;
    accepted += 1;
  }

  return {
    items: Array.from(grouped.values()),
    totalUnits,
    accepted,
    warnings,
  };
}

export async function parseAndStoreUploadedCsv(
  file: File,
  scenarioName: ScenarioId,
  store: Partial<Record<ScenarioId, ScenarioDataset>>
): Promise<UploadInventoryResponse> {
  const lines = splitCsvLines(await file.text());
  const headers = parseValidatedCsvHeader(lines);
  const indexes = buildCsvMetadataIndexes();
  const base = cloneDataset(BASE_FIXTURES.challenge);
  const aggregated = aggregateUploadedRows(lines, headers, base.as_of_date, indexes);
  const { facilities, items } = applyUploadedDataset(
    base,
    scenarioName,
    aggregated.items,
    indexes
  );
  store[scenarioName] = base;

  return buildUploadResponseSummary({
    scenarioName,
    filename: file.name,
    rowsProcessed: lines.length - 1,
    accepted: aggregated.accepted,
    facilitiesCount: facilities.length,
    items,
    totalUnits: aggregated.totalUnits,
    warnings: aggregated.warnings,
  });
}
