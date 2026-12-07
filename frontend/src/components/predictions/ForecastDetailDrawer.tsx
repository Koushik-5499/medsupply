import type { ForecastItem } from '../../types';
import { CloseIcon } from '../Icons';
import { RiskBadge } from '../RiskBadge';
import { ConsumptionTrendChart } from './ConsumptionTrendChart';

export interface ForecastDetailDrawerProps {
  forecast: ForecastItem;
  onClose: () => void;
}

export function ForecastDetailDrawer({
  forecast,
  onClose,
}: ForecastDetailDrawerProps) {
  return (
    <section
      className="batch-detail-panel"
      aria-labelledby="forecast-drawer-title"
    >
      <div className="panel-header">
        <div>
          <h2 id="forecast-drawer-title" className="panel-title">
            {forecast.medicine_name} — {forecast.facility_name}
          </h2>
          <p className="panel-description">
            Forecast detail & {forecast.history_days_used}-day consumption velocity breakdown
          </p>
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onClose}
        >
          <CloseIcon />
          <span>Close forecast details</span>
        </button>
      </div>

      <div className="batch-detail-meta">
        <span>
          Current Stock: <strong>{forecast.current_stock} units</strong>
        </span>
        <span>
          Avg Daily Use: <strong>{forecast.avg_daily_consumption}/day</strong>
        </span>
        <span>
          Recent 14d Avg: <strong>{forecast.recent_14d_avg}/day</strong> ({forecast.consumption_trend})
        </span>
        <span>
          Days to Stockout:{' '}
          <strong>
            {forecast.days_to_stockout !== null
              ? `${forecast.days_to_stockout} days`
              : 'Unlimited'}
          </strong>
        </span>
        <span>
          Predicted Date:{' '}
          <strong>{forecast.predicted_stockout_date ?? 'N/A'}</strong>
        </span>
        <span>
          30d Projected Demand:{' '}
          <strong>{forecast.projected_consumption_30d} units</strong>
        </span>
        <span>
          Confidence: <strong>{Math.round(forecast.confidence * 100)}%</strong>
        </span>
        <RiskBadge level={forecast.risk_level} />
      </div>

      <ConsumptionTrendChart forecast={forecast} />
    </section>
  );
}
