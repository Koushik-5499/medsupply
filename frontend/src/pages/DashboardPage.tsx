import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
import { ErrorState, FacilityMap, ForecastChart, Skeleton } from '../components';
import {
  buildDashboardRecommendations,
  DashboardRecommendationsSection,
  DashboardStatsGrid,
  type DashboardBundle,
  type DashboardMetrics,
} from '../components/dashboard/DashboardSections';
import { useAppState } from '../context/AppStateContext';

function computeDashboardMetrics(data: DashboardBundle): DashboardMetrics {
  const uniqueMedicines = new Set(data.inventory.items.map((item) => item.medicine_id))
    .size;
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

export function DashboardPage() {
  const { scenario } = useAppState();

  const { data, isLoading, error, retry } = useApiQuery<DashboardBundle>(
    async (signal) => {
      const [facilities, inventory, forecast, expiry, redistribution, procurement] =
        await Promise.all([
          apiClient.getFacilities(scenario, { signal }),
          apiClient.getInventory({ scenario }, { signal }),
          apiClient.getForecast({ scenario }, { signal }),
          apiClient.getExpiry({ scenario, horizon_days: 30 }, { signal }),
          apiClient.getRedistribution({ scenario }, { signal }),
          apiClient.getProcurement({ scenario }, { signal }),
        ]);

      return {
        facilities,
        inventory,
        forecast,
        expiry,
        redistribution,
        procurement,
      };
    },
    [scenario]
  );

  const [chartSelection, setChartSelection] = useState<{
    scenario: string;
    facilityId: string;
    medicineId: string;
  } | null>(null);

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
    setChartSelection({
      scenario,
      facilityId: selectedFacilityId,
      medicineId,
    });
  };

  const metrics = useMemo(() => (data ? computeDashboardMetrics(data) : null), [data]);
  const recommendations = useMemo(
    () => (data ? buildDashboardRecommendations(data) : []),
    [data]
  );

  const liveStatusMessage = useMemo(() => {
    if (isLoading) {
      return `Loading dashboard supply intelligence for ${scenario} scenario.`;
    }
    if (error) {
      return `Failed to load dashboard data: ${error.message}`;
    }
    if (metrics) {
      return `Dashboard updated for ${scenario} scenario: ${metrics.uniqueMedicines} medicines tracked, ${metrics.atRisk7d} critical stockouts within 7 days, ${metrics.expiringBatches} expiring batches, ${metrics.suggestedTransfers} suggested transfers.`;
    }
    return '';
  }, [isLoading, error, metrics, scenario]);

  if (error) {
    return (
      <div className="page-stack">
        <div className="sr-only" aria-live="polite">
          {liveStatusMessage}
        </div>
        <h1 className="page-title">Supply Intelligence Dashboard</h1>
        <ErrorState
          title="Unable to load dashboard intelligence"
          message={error.message}
          onRetry={retry}
        />
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="sr-only" aria-live="polite">
        {liveStatusMessage}
      </div>

      <div className="page-header">
        <div>
          <h1 className="page-title">Supply Intelligence Dashboard</h1>
          <p className="page-subtitle">
            Real-time simulated stockout risk, expiry exposure, and facility
            coordination.
          </p>
        </div>

        {data ? (
          <span className="page-meta-chip">
            Snapshot: <strong>{data.facilities.as_of_date}</strong> ·{' '}
            <span>{scenario}</span>
          </span>
        ) : null}
      </div>

      <DashboardStatsGrid data={data} metrics={metrics} isLoading={isLoading} />

      {isLoading || !data ? (
        <div className="dashboard-split-grid">
          <div className="panel-card">
            <Skeleton lines={5} height="2rem" label="Loading stockout chart" />
          </div>
          <div className="panel-card">
            <Skeleton lines={5} height="2rem" label="Loading facility map" />
          </div>
        </div>
      ) : (
        <div className="dashboard-split-grid">
          <ForecastChart
            forecasts={data.forecast.forecasts}
            asOfDate={data.forecast.as_of_date}
            selectedFacilityId={selectedFacilityId}
            selectedMedicineId={selectedMedicineId}
            onSelectFacility={handleSelectFacility}
            onSelectMedicine={handleSelectMedicine}
          />

          <FacilityMap
            facilities={data.facilities.facilities}
            forecasts={data.forecast.forecasts}
          />
        </div>
      )}

      <DashboardRecommendationsSection
        recommendations={recommendations}
        isLoading={isLoading}
      />
    </div>
  );
}
