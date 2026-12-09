import type {
  ExpiryResponse,
  FacilitiesResponse,
  ForecastResponse,
  InventoryResponse,
  ProcurementResponse,
  RedistributionResponse,
  RiskLevel,
} from '../../types';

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

export interface TopRecommendation {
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
    data.forecast.forecasts.at(0);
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
    data.redistribution.proposals.at(0);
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
    data.procurement.recommendations.at(0);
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
  const skipped = data.procurement.skipped_recommendations?.at(0);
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

