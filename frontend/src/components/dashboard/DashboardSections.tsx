import { Link } from 'react-router-dom';
import type {
  ExpiryResponse,
  FacilitiesResponse,
  ForecastResponse,
  InventoryResponse,
  ProcurementResponse,
  RedistributionResponse,
  RiskLevel,
} from '../../types';
import {
  ArrowRightIcon,
  CriticalRiskIcon,
  InventoryIcon,
  PredictionsIcon,
  RedistributionIcon,
} from '../Icons';
import { EmptyState, RiskBadge, Skeleton, StatCard } from '../index';

export interface DashboardBundle {
  facilities: FacilitiesResponse;
  inventory: InventoryResponse;
  forecast: ForecastResponse;
  expiry: ExpiryResponse;
  redistribution: RedistributionResponse;
  procurement: ProcurementResponse;
}

export interface DashboardMetrics {
  uniqueMedicines: number;
  totalUnits: number;
  atRisk7d: number;
  expiringBatches: number;
  expiringUnits: number;
  suggestedTransfers: number;
  transferUnits: number;
  expirySaved: number;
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

function buildStockoutRecommendation(data: DashboardBundle): TopRecommendation | null {
  const top =
    data.forecast.forecasts.find((f) => f.risk_level === 'critical') ??
    data.forecast.forecasts.find((f) => f.risk_level === 'high') ??
    data.forecast.forecasts[0];
  if (!top) return null;

  const reason =
    top.days_to_stockout !== null
      ? `Only ${top.current_stock} units left (${top.days_to_stockout} days cover at ${top.avg_daily_consumption}/day; stockout ${top.predicted_stockout_date ?? ''}).`
      : `Monitor baseline stock of ${top.current_stock} units.`;

  return {
    id: 'rec-stockout',
    category: 'Prevent Stockout',
    riskLevel: top.risk_level,
    title: `${top.medicine_name} at ${top.facility_name}`,
    reason,
    to: '/predictions',
    linkLabel: 'View predictions',
  };
}

function buildRedistributeRecommendation(
  data: DashboardBundle
): TopRecommendation | null {
  const top =
    data.redistribution.proposals.find((p) => p.status === 'pending') ??
    data.redistribution.proposals[0];
  if (!top) return null;

  const reason =
    top.expiry_benefit > 0
      ? `Prevents stockout via ${top.transit_hours}h transit while rescuing ${top.expiry_benefit} expiring units.`
      : `Rebalances surplus stock across ${top.transit_hours}h route without breaching safety reserves.`;

  return {
    id: 'rec-redistribute',
    category: 'Redistribute',
    riskLevel: top.expiry_benefit > 0 ? 'high' : 'medium',
    title: `Move ${top.quantity} ${top.medicine_name}: ${top.from_facility} → ${top.to_facility}`,
    reason,
    to: '/redistribution',
    linkLabel: 'Review transfers',
  };
}

function buildProcurementRecommendation(
  data: DashboardBundle
): TopRecommendation | null {
  const top =
    data.procurement.recommendations.find((r) => r.urgency === 'immediate') ??
    data.procurement.recommendations[0];
  if (top) {
    return {
      id: 'rec-procure',
      category: 'Procure',
      riskLevel: top.urgency === 'immediate' ? 'critical' : 'medium',
      title: `Order ${top.recommended_quantity} ${top.medicine_name} for ${top.facility_id}`,
      reason: `Current stock (${top.current_stock}) is near/below reorder point (${top.reorder_point}) with ${top.lead_time_days}-day supplier lead time.`,
      to: '/procurement',
      linkLabel: 'Open procurement',
    };
  }
  const skipped = data.procurement.skipped_recommendations?.[0];
  if (!skipped) return null;

  return {
    id: 'rec-procure',
    category: 'Procure',
    riskLevel: 'low',
    title: `Supplier order deferred for ${skipped.medicine_name} at ${skipped.facility_id}`,
    reason: skipped.reason,
    to: '/procurement',
    linkLabel: 'View procurement plan',
  };
}

export function buildDashboardRecommendations(
  data: DashboardBundle
): TopRecommendation[] {
  return [
    buildStockoutRecommendation(data),
    buildRedistributeRecommendation(data),
    buildProcurementRecommendation(data),
  ].filter((rec): rec is TopRecommendation => rec !== null);
}

export function DashboardStatsGrid({
  data,
  metrics,
  isLoading,
}: Readonly<{
  data: DashboardBundle | null;
  metrics: DashboardMetrics | null;
  isLoading: boolean;
}>) {
  const atRiskCount = metrics?.atRisk7d ?? 0;
  const expiringCount = metrics?.expiringBatches ?? 0;

  return (
    <section className="stats-grid" aria-label="Key supply metrics">
      <StatCard
        title="Total Medicines Tracked"
        value={metrics?.uniqueMedicines ?? 0}
        subtitle={data ? `Across ${data.facilities.count} facilities` : undefined}
        delta={metrics ? `${metrics.totalUnits} total units` : undefined}
        icon={<InventoryIcon />}
        accent="brand"
        loading={isLoading}
      />
      <StatCard
        title="At Risk of Stockout"
        value={atRiskCount}
        subtitle="Within 7 days"
        delta={
          data
            ? `${data.forecast.summary.critical} critical (≤4d), ${data.forecast.summary.high} high (4–7d)`
            : undefined
        }
        icon={<CriticalRiskIcon />}
        accent={atRiskCount > 0 ? 'critical' : 'low'}
        loading={isLoading}
      />
      <StatCard
        title="Expiring Soon"
        value={expiringCount}
        subtitle="Batches within 30 days"
        delta={metrics ? `${metrics.expiringUnits} units likely unused` : undefined}
        icon={<PredictionsIcon />}
        accent={expiringCount > 0 ? 'high' : 'low'}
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
  );
}

export function DashboardRecommendationsSection({
  recommendations,
  isLoading,
}: Readonly<{
  recommendations: TopRecommendation[];
  isLoading: boolean;
}>) {
  return (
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
  );
}
