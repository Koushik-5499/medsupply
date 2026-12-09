import { ErrorState, FacilityMap, ForecastChart, Skeleton } from '../components';
import {
  DashboardRecommendationsSection,
  DashboardStatsGrid,
  type DashboardBundle,
} from '../components/dashboard/DashboardSections';
import { useDashboardData } from '../hooks/useDashboardData';

function DashboardChartsRow({
  isLoading,
  data,
  selectedFacilityId,
  selectedMedicineId,
  onSelectFacility,
  onSelectMedicine,
}: Readonly<{
  isLoading: boolean;
  data: DashboardBundle | null;
  selectedFacilityId: string;
  selectedMedicineId: string;
  onSelectFacility: (id: string) => void;
  onSelectMedicine: (id: string) => void;
}>) {
  if (isLoading || !data) {
    return (
      <div className="dashboard-split-grid">
        <div className="panel-card">
          <Skeleton lines={5} height="2rem" label="Loading stockout chart" />
        </div>
        <div className="panel-card">
          <Skeleton lines={5} height="2rem" label="Loading facility map" />
        </div>
      </div>
    );
  }
  return (
    <div className="dashboard-split-grid">
      <ForecastChart
        forecasts={data.forecast.forecasts}
        asOfDate={data.forecast.as_of_date}
        selectedFacilityId={selectedFacilityId}
        selectedMedicineId={selectedMedicineId}
        onSelectFacility={onSelectFacility}
        onSelectMedicine={onSelectMedicine}
      />
      <FacilityMap
        facilities={data.facilities.facilities}
        forecasts={data.forecast.forecasts}
      />
    </div>
  );
}

function DashboardHeader({
  asOfDate,
  scenario,
}: Readonly<{ asOfDate?: string; scenario: string }>) {
  return (
    <div className="page-header">
      <div>
        <h1 className="page-title">Supply Intelligence Dashboard</h1>
        <p className="page-subtitle">
          Real-time simulated stockout risk, expiry exposure, and facility coordination.
        </p>
      </div>
      {asOfDate ? (
        <span className="page-meta-chip">
          Snapshot: <strong>{asOfDate}</strong> · <span>{scenario}</span>
        </span>
      ) : null}
    </div>
  );
}

export function DashboardPage() {
  const dash = useDashboardData();

  if (dash.error) {
    return (
      <div className="page-stack">
        <div className="sr-only" aria-live="polite">
          {dash.liveStatusMessage}
        </div>
        <h1 className="page-title">Supply Intelligence Dashboard</h1>
        <ErrorState
          title="Unable to load dashboard intelligence"
          message={dash.error.message}
          onRetry={dash.retry}
        />
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="sr-only" aria-live="polite">
        {dash.liveStatusMessage}
      </div>
      <DashboardHeader
        asOfDate={dash.data?.facilities.as_of_date}
        scenario={dash.scenario}
      />
      <DashboardStatsGrid
        data={dash.data}
        metrics={dash.metrics}
        isLoading={dash.isLoading}
      />
      <DashboardChartsRow
        isLoading={dash.isLoading}
        data={dash.data}
        selectedFacilityId={dash.selectedFacilityId}
        selectedMedicineId={dash.selectedMedicineId}
        onSelectFacility={dash.handleSelectFacility}
        onSelectMedicine={dash.handleSelectMedicine}
      />
      <DashboardRecommendationsSection
        recommendations={dash.recommendations}
        isLoading={dash.isLoading}
      />
    </div>
  );
}
