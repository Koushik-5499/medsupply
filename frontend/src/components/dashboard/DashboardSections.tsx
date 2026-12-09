import { Link } from 'react-router-dom';
import {
  ArrowRightIcon,
  CriticalRiskIcon,
  InventoryIcon,
  PredictionsIcon,
  RedistributionIcon,
} from '../Icons';
import { EmptyState, RiskBadge, Skeleton, StatCard, type StatCardProps } from '../index';
import {
  buildDashboardRecommendations,
  type DashboardBundle,
  type DashboardMetrics,
  type TopRecommendation,
} from './dashboardMetrics';

export {
  buildDashboardRecommendations,
  type DashboardBundle,
  type DashboardMetrics,
};

function buildMetricSummaryCards(
  data: DashboardBundle | null,
  metrics: DashboardMetrics | null,
  isLoading: boolean
): StatCardProps[] {
  return [
    {
      title: 'Total Medicines Tracked',
      value: metrics ? metrics.uniqueMedicines : 0,
      subtitle: data ? `Across ${data.facilities.count} facilities` : undefined,
      delta: metrics ? `${metrics.totalUnits} total units` : undefined,
      icon: <InventoryIcon />,
      accent: 'brand',
      loading: isLoading,
    },
    {
      title: 'Suggested Transfers',
      value: metrics ? metrics.suggestedTransfers : 0,
      subtitle: metrics ? `${metrics.transferUnits} units proposed` : undefined,
      delta: metrics ? `Saves ${metrics.expirySaved} expiring units` : undefined,
      icon: <RedistributionIcon />,
      accent: 'brand',
      loading: isLoading,
    },
  ];
}

function buildAlertSummaryCards(
  data: DashboardBundle | null,
  metrics: DashboardMetrics | null,
  isLoading: boolean
): StatCardProps[] {
  const atRiskCount = metrics ? metrics.atRisk7d : 0;
  const expiringCount = metrics ? metrics.expiringBatches : 0;
  return [
    {
      title: 'At Risk of Stockout',
      value: atRiskCount,
      subtitle: 'Within 7 days',
      delta: data
        ? `${data.forecast.summary.critical} critical (≤4d), ${data.forecast.summary.high} high (4–7d)`
        : undefined,
      icon: <CriticalRiskIcon />,
      accent: atRiskCount > 0 ? 'critical' : 'low',
      loading: isLoading,
    },
    {
      title: 'Expiring Soon',
      value: expiringCount,
      subtitle: 'Batches within 30 days',
      delta: metrics ? `${metrics.expiringUnits} units likely unused` : undefined,
      icon: <PredictionsIcon />,
      accent: expiringCount > 0 ? 'high' : 'low',
      loading: isLoading,
    },
  ];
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
  const [trackedCard, transfersCard] = buildMetricSummaryCards(
    data,
    metrics,
    isLoading
  );
  const [stockoutCard, expiryCard] = buildAlertSummaryCards(data, metrics, isLoading);
  const cards = [trackedCard, stockoutCard, expiryCard, transfersCard];
  return (
    <section className="stats-grid" aria-label="Key supply metrics">
      {cards.map((card) => (
        <StatCard key={card.title} {...card} />
      ))}
    </section>
  );
}

function DashboardRecommendationBody({
  recommendations,
  isLoading,
}: Readonly<{
  recommendations: TopRecommendation[];
  isLoading: boolean;
}>) {
  if (isLoading) {
    return <Skeleton lines={3} height="2.25rem" label="Loading recommendations" />;
  }
  if (recommendations.length === 0) {
    return (
      <EmptyState
        title="No urgent recommendations"
        description="All facilities currently maintain safe inventory buffers."
      />
    );
  }
  return (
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
      <DashboardRecommendationBody
        recommendations={recommendations}
        isLoading={isLoading}
      />
    </section>
  );
}
