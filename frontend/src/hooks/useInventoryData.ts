import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { apiClient, useApiQuery } from '../api';
import {
  classifyMatrixCell,
  type EnrichedCell,
  type InventoryBundle,
  type MedicineOption,
} from '../components/inventory/inventoryHelpers';
import { useAppState } from '../context/AppStateContext';
import type { ForecastItem, ScenarioId, UploadInventoryResponse } from '../types';
import { fetchScenarioCoreBundle } from '../utils/supplyFormatting';

function buildEnrichedMap(data: InventoryBundle | null): Map<string, EnrichedCell> {
  const map = new Map<string, EnrichedCell>();
  if (!data) return map;

  const fcIndex = new Map<string, ForecastItem>();
  for (const fc of data.forecast.forecasts) {
    fcIndex.set(`${fc.facility_id}::${fc.medicine_id}`, fc);
  }
  for (const item of data.inventory.items) {
    const key = `${item.facility_id}::${item.medicine_id}`;
    map.set(key, classifyMatrixCell(item, fcIndex.get(key) ?? null));
  }
  return map;
}

function collectMedicineOptions(data: InventoryBundle | null): MedicineOption[] {
  if (!data) return [];
  const seen = new Map<string, MedicineOption>();
  for (const item of data.inventory.items) {
    if (!seen.has(item.medicine_id)) {
      seen.set(item.medicine_id, {
        id: item.medicine_id,
        name: item.medicine_name,
        generic: item.generic_name,
        coldChain: item.cold_chain_required,
      });
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.id.localeCompare(b.id));
}

function useInventoryUpload(
  setScenario: (s: ScenarioId) => void,
  onUploaded: () => void
) {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] =
    useState<UploadInventoryResponse | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsUploading(true);
    setUploadError(null);
    setUploadSuccess(null);
    try {
      const response = await apiClient.uploadInventory(file, 'uploaded');
      setUploadSuccess(response);
      setScenario('uploaded');
      onUploaded();
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Failed to upload inventory CSV.'
      );
    } finally {
      setIsUploading(false);
    }
  };

  return {
    isUploading,
    uploadSuccess,
    uploadError,
    setUploadError,
    fileInputRef,
    handleFileChange,
  };
}

export function useInventoryData() {
  const { scenario, setScenario } = useAppState();
  const [uploadNonce, setUploadNonce] = useState(0);

  const query = useApiQuery<InventoryBundle>(
    (signal) => fetchScenarioCoreBundle(scenario, signal),
    [scenario, uploadNonce]
  );

  const enrichedMap = useMemo(() => buildEnrichedMap(query.data), [query.data]);
  const allCells = useMemo(() => Array.from(enrichedMap.values()), [enrichedMap]);
  const medicineOptions = useMemo(
    () => collectMedicineOptions(query.data),
    [query.data]
  );
  const upload = useInventoryUpload(setScenario, () => {
    setUploadNonce((n) => n + 1);
  });

  return {
    ...query,
    scenario,
    enrichedMap,
    allCells,
    medicineOptions,
    ...upload,
  };
}

