import { ErrorState, FacilityMap, ForecastChart, Skeleton } from '../components';
import {
  DashboardRecommendationsSection,
  DashboardStatsGrid,
} from '../components/dashboard/DashboardSections';
import { useDashboardData } from '../hooks/useDashboardData';

export function DashboardPage() {
  const {
    data,
    isLoading,
    error,
    retry,
    scenario,
    selectedFacilityId,
    selectedMedicineId,
    handleSelectFacility,
    handleSelectMedicine,
    metrics,
    recommendations,
    liveStatusMessage,
  } = useDashboardData();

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
