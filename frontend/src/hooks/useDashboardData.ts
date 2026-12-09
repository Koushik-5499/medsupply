import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
import {
  buildDashboardRecommendations,
  type DashboardBundle,
  type DashboardMetrics,
} from '../components/dashboard/DashboardSections';
import { useAppState } from '../context/AppStateContext';

function computeDashboardMetrics(data: DashboardBundle): DashboardMetrics {
  const uniqueMedicines = new Set(
    data.inventory.items.map((item) => item.medicine_id)
  ).size;
  const totalUnits = data.inventory.items.reduce(
    (sum, item) => sum + item.total_quantity,
    0
  );
  const atRisk7d = data.forecast.forecasts.filter(
    (f) => f.days_to_stockout !== null && f.days_to_stockout <= 7.0
  ).length;

  return {
    uniqueMedicines,
    totalUnits,
    atRisk7d,
    expiringBatches: data.expiry.summary.at_risk_batches,
    expiringUnits: data.expiry.summary.total_units_likely_to_expire,
    suggestedTransfers: data.redistribution.summary.pending,
    transferUnits: data.redistribution.summary.total_units_proposed,
    expirySaved: data.redistribution.summary.total_expiry_units_saved,
  };
}

function buildDashboardStatus(
  isLoading: boolean,
  error: Error | null,
  metrics: DashboardMetrics | null,
  scenario: string
): string {
  if (isLoading) return `Loading dashboard supply intelligence for ${scenario} scenario.`;
  if (error) return `Failed to load dashboard data: ${error.message}`;
  if (!metrics) return '';
  return `Dashboard updated for ${scenario} scenario: ${metrics.uniqueMedicines} medicines tracked, ${metrics.atRisk7d} critical stockouts within 7 days, ${metrics.expiringBatches} expiring batches, ${metrics.suggestedTransfers} suggested transfers.`;
}

import type { ScenarioId } from '../types';

async function fetchDashboardBundle(
  scenario: ScenarioId,
  signal: AbortSignal
): Promise<DashboardBundle> {
  const [facilities, inventory, forecast, expiry, redistribution, procurement] =
    await Promise.all([
      apiClient.getFacilities(scenario, { signal }),
      apiClient.getInventory({ scenario }, { signal }),
      apiClient.getForecast({ scenario }, { signal }),
      apiClient.getExpiry({ scenario, horizon_days: 30 }, { signal }),
      apiClient.getRedistribution({ scenario }, { signal }),
      apiClient.getProcurement({ scenario }, { signal }),
    ]);
  return { facilities, inventory, forecast, expiry, redistribution, procurement };
}

function pickChartPairIds(
  scenario: ScenarioId,
  data: DashboardBundle | null,
  chartSelection: { scenario: string; facilityId: string; medicineId: string } | null
) {
  if (chartSelection?.scenario === scenario) {
    return {
      selectedFacilityId: chartSelection.facilityId,
      selectedMedicineId: chartSelection.medicineId,
    };
  }
  const firstForecast = data?.forecast.forecasts.at(0);
  return {
    selectedFacilityId: firstForecast ? firstForecast.facility_id : '',
    selectedMedicineId: firstForecast ? firstForecast.medicine_id : '',
  };
}

function useDashboardChartSelection(
  scenario: ScenarioId,
  data: DashboardBundle | null
) {
  const [chartSelection, setChartSelection] = useState<{
    scenario: string;
    facilityId: string;
    medicineId: string;
  } | null>(null);

  const { selectedFacilityId, selectedMedicineId } = pickChartPairIds(
    scenario,
    data,
    chartSelection
  );

  const handleSelectFacility = (facilityId: string) => {
    if (!data) return;
    const match =
      data.forecast.forecasts.find(
        (f) => f.facility_id === facilityId && f.medicine_id === selectedMedicineId
      ) ?? data.forecast.forecasts.find((f) => f.facility_id === facilityId);
    setChartSelection({
      scenario,
      facilityId,
      medicineId: match ? match.medicine_id : selectedMedicineId,
    });
  };

  const handleSelectMedicine = (medicineId: string) => {
    setChartSelection({ scenario, facilityId: selectedFacilityId, medicineId });
  };

  return {
    selectedFacilityId,
    selectedMedicineId,
    handleSelectFacility,
    handleSelectMedicine,
  };
}

export function useDashboardData() {
  const { scenario } = useAppState();
  const query = useApiQuery<DashboardBundle>(
    (signal) => fetchDashboardBundle(scenario, signal),
    [scenario]
  );

  const { data, isLoading, error } = query;
  const selection = useDashboardChartSelection(scenario, data);
  const metrics = useMemo(
    () => (data ? computeDashboardMetrics(data) : null),
    [data]
  );
  const recommendations = useMemo(
    () => (data ? buildDashboardRecommendations(data) : []),
    [data]
  );
  const liveStatusMessage = useMemo(
    () => buildDashboardStatus(isLoading, error, metrics, scenario),
    [isLoading, error, metrics, scenario]
  );

  return {
    ...query,
    scenario,
    ...selection,
    metrics,
    recommendations,
    liveStatusMessage,
  };
}

