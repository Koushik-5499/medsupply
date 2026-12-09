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

export function useDashboardData() {
  const { scenario } = useAppState();
  const [chartSelection, setChartSelection] = useState<{
    scenario: string;
    facilityId: string;
    medicineId: string;
  } | null>(null);

  const query = useApiQuery<DashboardBundle>(async (signal) => {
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
  }, [scenario]);

  const { data, isLoading, error } = query;
  const selectedFacilityId =
    chartSelection?.scenario === scenario
      ? chartSelection.facilityId
      : (data?.forecast.forecasts[0]?.facility_id ?? '');
  const selectedMedicineId =
    chartSelection?.scenario === scenario
      ? chartSelection.medicineId
      : (data?.forecast.forecasts[0]?.medicine_id ?? '');

  const handleSelectFacility = (facilityId: string) => {
    if (!data) return;
    const match =
      data.forecast.forecasts.find(
        (f) => f.facility_id === facilityId && f.medicine_id === selectedMedicineId
      ) ?? data.forecast.forecasts.find((f) => f.facility_id === facilityId);
    setChartSelection({
      scenario,
      facilityId,
      medicineId: match?.medicine_id ?? selectedMedicineId,
    });
  };

  const handleSelectMedicine = (medicineId: string) => {
    setChartSelection({ scenario, facilityId: selectedFacilityId, medicineId });
  };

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
    selectedFacilityId,
    selectedMedicineId,
    handleSelectFacility,
    handleSelectMedicine,
    metrics,
    recommendations,
    liveStatusMessage,
  };
}

