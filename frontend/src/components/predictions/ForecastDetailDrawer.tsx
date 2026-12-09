import { useEffect, useRef } from 'react';
import type { ForecastItem } from '../../types';
import { CloseIcon } from '../Icons';
import { RiskBadge } from '../RiskBadge';
import { ConsumptionTrendChart } from './ConsumptionTrendChart';

export interface ForecastDetailDrawerProps {
  forecast: ForecastItem;
  onClose: () => void;
}

function ForecastMetaRow({ forecast }: Readonly<{ forecast: ForecastItem }>) {
  const coverLabel =
    forecast.days_to_stockout !== null ? `${forecast.days_to_stockout} days` : 'Unlimited';
  return (
    <div className="batch-detail-meta">
      <span>
        Current Stock: <strong>{forecast.current_stock} units</strong>
      </span>
      <span>
        Avg Daily Use: <strong>{forecast.avg_daily_consumption}/day</strong>
      </span>
      <span>
        Recent 14d Avg: <strong>{forecast.recent_14d_avg}/day</strong> (
        {forecast.consumption_trend})
      </span>
      <span>
        Days to Stockout: <strong>{coverLabel}</strong>
      </span>
      <span>
        Predicted Date: <strong>{forecast.predicted_stockout_date ?? 'N/A'}</strong>
      </span>
      <span>
        30d Projected Demand: <strong>{forecast.projected_consumption_30d} units</strong>
      </span>
      <span>
        Confidence: <strong>{Math.round(forecast.confidence * 100)}%</strong>
      </span>
      <RiskBadge level={forecast.risk_level} />
    </div>
  );
}

function ForecastDrawerHeader({
  forecast,
  onClose,
}: Readonly<{
  forecast: ForecastItem;
  onClose: () => void;
}>) {
  return (
    <div className="panel-header">
      <div>
        <h2 id="forecast-drawer-title" className="panel-title">
          {forecast.medicine_name} — {forecast.facility_name}
        </h2>
        <p className="panel-description">
          Forecast detail & {forecast.history_days_used}-day consumption velocity
          breakdown
        </p>
      </div>
      <button type="button" className="btn btn-secondary" onClick={onClose}>
        <CloseIcon />
        <span>Close forecast details</span>
      </button>
    </div>
  );
}

export function ForecastDetailDrawer({
  forecast,
  onClose,
}: Readonly<ForecastDetailDrawerProps>) {
  const drawerRef = useRef<HTMLElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    drawerRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus({ preventScroll: true });
    };
  }, [forecast.facility_id, forecast.medicine_id]);

  return (
    <section
      ref={drawerRef}
      tabIndex={-1}
      className="batch-detail-panel"
      aria-labelledby="forecast-drawer-title"
    >
      <ForecastDrawerHeader forecast={forecast} onClose={onClose} />
      <ForecastMetaRow forecast={forecast} />
      <ConsumptionTrendChart forecast={forecast} />
    </section>
  );
}
