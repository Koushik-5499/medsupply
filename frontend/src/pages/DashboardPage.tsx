import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient, useApiQuery } from '../api';
import {
  EmptyState,
  ErrorState,
  FacilityMap,
  ForecastChart,
  Skeleton,
  StatCard,
  RiskBadge,
} from '../components';
import {
  ArrowRightIcon,
  InventoryIcon,
  PredictionsIcon,
  RedistributionIcon,
  CriticalRiskIcon,
} from '../components/Icons';
import { useAppState } from '../context/AppStateContext';
import type {
  ExpiryResponse,
  FacilitiesResponse,
  ForecastResponse,
  InventoryResponse,
  ProcurementResponse,
  RedistributionResponse,
  RiskLevel,
} from '../types';

interface DashboardBundle {
  facilities: FacilitiesResponse;
  inventory: InventoryResponse;
  forecast: ForecastResponse;
  expiry: ExpiryResponse;
  redistribution: RedistributionResponse;
  procurement: ProcurementResponse;
}

interface TopRecommendation {
  id: string;
  category: 'Prevent Stockout' | 'Redistribute' | 'Procure';
  riskLevel: RiskLevel;
  title: string;
  reason: string;
  to: string;
  linkLabel: string;
}

function buildTopRecommendations(data: DashboardBundle): TopRecommendation[] {
  const actions: TopRecommendation[] = [];

  const topForecast =
    data.forecast.forecasts.find((f) => f.risk_level === 'critical') ??
    data.forecast.forecasts.find((f) => f.risk_level === 'high') ??
    data.forecast.forecasts[0];

  if (topForecast) {
    actions.push({
      id: 'rec-stockout',
      category: 'Prevent Stockout',
      riskLevel: topForecast.risk_level,
      title: `${topForecast.medicine_name} at ${topForecast.facility_name}`,
      reason:
        topForecast.days_to_stockout !== null
          ? `Only ${topForecast.current_stock} units left (${topForecast.days_to_stockout} days cover at ${topForecast.avg_daily_consumption}/day; stockout ${topForecast.predicted_stockout_date}).`
          : `Monitor baseline stock of ${topForecast.current_stock} units.`,
      to: '/predictions',
      linkLabel: 'View predictions',
    });
  }

  const topTransfer =
    data.redistribution.proposals.find((p) => p.status === 'pending') ??
    data.redistribution.proposals[0];

  if (topTransfer) {
    actions.push({
      id: 'rec-redistribute',
      category: 'Redistribute',
      riskLevel: topTransfer.expiry_benefit > 0 ? 'high' : 'medium',
      title: `Move ${topTransfer.quantity} ${topTransfer.medicine_name}: ${topTransfer.from_facility} → ${topTransfer.to_facility}`,
      reason:
        topTransfer.expiry_benefit > 0
          ? `Prevents stockout via ${topTransfer.transit_hours}h transit while rescuing ${topTransfer.expiry_benefit} expiring units.`
          : `Rebalances surplus stock across ${topTransfer.transit_hours}h route without breaching safety reserves.`,
      to: '/redistribution',
      linkLabel: 'Review transfers',
    });
  }

  const topProcure =
    data.procurement.recommendations.find((r) => r.urgency === 'immediate') ??
    data.procurement.recommendations[0];

  if (topProcure) {
    actions.push({
      id: 'rec-procure',
      category: 'Procure',
      riskLevel: topProcure.urgency === 'immediate' ? 'critical' : 'medium',
      title: `Order ${topProcure.recommended_quantity} ${topProcure.medicine_name} for ${topProcure.facility_id}`,
      reason: `Current stock (${topProcure.current_stock}) is near/below reorder point (${topProcure.reorder_point}) with ${topProcure.lead_time_days}-day supplier lead time.`,
      to: '/procurement',
      linkLabel: 'Open procurement',
    });
  } else if (
    data.procurement.skipped_recommendations &&
    data.procurement.skipped_recommendations.length > 0
  ) {
    const firstSkip = data.procurement.skipped_recommendations[0];
    actions.push({
      id: 'rec-procure',
      category: 'Procure',
      riskLevel: 'low',
      title: `Supplier order deferred for ${firstSkip.medicine_name} at ${firstSkip.facility_id}`,
      reason: firstSkip.reason,
      to: '/procurement',
      linkLabel: 'View procurement plan',
    });
  }

  return actions;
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

  const metrics = useMemo(() => {
    if (!data) return null;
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
    const expiringBatches = data.expiry.summary.at_risk_batches;
    const expiringUnits = data.expiry.summary.total_units_likely_to_expire;
    const suggestedTransfers = data.redistribution.summary.pending;

    return {
      uniqueMedicines,
      totalUnits,
      atRisk7d,
      expiringBatches,
      expiringUnits,
      suggestedTransfers,
      transferUnits: data.redistribution.summary.total_units_proposed,
      expirySaved: data.redistribution.summary.total_expiry_units_saved,
    };
  }, [data]);

  const recommendations = useMemo(
    () => (data ? buildTopRecommendations(data) : []),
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

      <section className="stats-grid" aria-label="Key supply metrics">
        <StatCard
          title="Total Medicines Tracked"
          value={metrics?.uniqueMedicines ?? 0}
          subtitle={
            metrics && data ? `Across ${data.facilities.count} facilities` : undefined
          }
          delta={metrics ? `${metrics.totalUnits} total units` : undefined}
          icon={<InventoryIcon />}
          accent="brand"
          loading={isLoading}
        />

        <StatCard
          title="At Risk of Stockout"
          value={metrics?.atRisk7d ?? 0}
          subtitle="Within 7 days"
          delta={
            data
              ? `${data.forecast.summary.critical} critical (≤4d), ${data.forecast.summary.high} high (4–7d)`
              : undefined
          }
          icon={<CriticalRiskIcon />}
          accent={metrics && metrics.atRisk7d > 0 ? 'critical' : 'low'}
          loading={isLoading}
        />

        <StatCard
          title="Expiring Soon"
          value={metrics?.expiringBatches ?? 0}
          subtitle="Batches within 30 days"
          delta={metrics ? `${metrics.expiringUnits} units likely unused` : undefined}
          icon={<PredictionsIcon />}
          accent={metrics && metrics.expiringBatches > 0 ? 'high' : 'low'}
          loading={isLoading}
        />

        <StatCard
          title="Suggested Transfers"
          value={metrics?.suggestedTransfers ?? 0}
          subtitle={metrics ? `${metrics.transferUnits} units proposed` : undefined}
          delta={metrics ? `Saves ${metrics.expirySaved} expiring units` : undefined}
          icon={<RedistributionIcon />}
          accent="brand"
          loading={isLoading}
        />
      </section>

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

      <section className="panel-card" aria-labelledby="ai-recs-heading">
        <div className="panel-header">
          <div>
            <h2 id="ai-recs-heading" className="panel-title">
              AI Recommendations
            </h2>
            <p className="panel-description">
              Top priority actions combining stockout forecasting, expiry rescue, and
              procurement lead times.
            </p>
          </div>
          <Link to="/ai-insights" className="recommendation-link">
            <span>Explore AI Insights</span>
            <ArrowRightIcon />
          </Link>
        </div>

        {isLoading ? (
          <Skeleton lines={3} height="2.25rem" label="Loading recommendations" />
        ) : recommendations.length === 0 ? (
          <EmptyState
            title="No urgent recommendations"
            description="All facilities currently maintain safe inventory buffers."
          />
        ) : (
          <div className="recommendations-grid">
            {recommendations.map((rec) => (
              <article key={rec.id} className="recommendation-card">
                <div>
                  <div className="recommendation-card-top">
                    <span className="recommendation-category">{rec.category}</span>
                    <RiskBadge level={rec.riskLevel} />
                  </div>
                  <h3 className="recommendation-title">{rec.title}</h3>
                  <p className="recommendation-reason">{rec.reason}</p>
                </div>
                <Link to={rec.to} className="recommendation-link">
                  <span>{rec.linkLabel}</span>
                  <ArrowRightIcon />
                </Link>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
