import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ForecastItem } from '../../types';
import { CHART_TOOLTIP_STYLE } from '../chartTheme';
import { RiskBadge } from '../RiskBadge';
import type { ProjectionPoint } from './forecastChartHelpers';

export function ForecastSummaryStrip({
  forecast,
}: Readonly<{ forecast: ForecastItem }>) {
  const coverLabel =
    forecast.days_to_stockout !== null ? `${forecast.days_to_stockout} days` : 'Unlimited';

  return (
    <div className="chart-summary-strip">
      <div className="chart-summary-metrics">
        <span>
          Stock: <strong>{forecast.current_stock} units</strong>
        </span>
        <span>
          Burn: <strong>{forecast.avg_daily_consumption}/day</strong>
        </span>
        <span>
          Cover: <strong>{coverLabel}</strong>
        </span>
        <span>
          Stockout Date:{' '}
          <strong>{forecast.predicted_stockout_date ?? 'Not within horizon'}</strong>
        </span>
      </div>
      <RiskBadge level={forecast.risk_level} />
    </div>
  );
}

interface ForecastChartSurfaceProps {
  projection: ProjectionPoint[];
  stockoutPoint: ProjectionPoint | null;
  chartSummary: string;
}

export function ForecastChartSurface({
  projection,
  stockoutPoint,
  chartSummary,
}: Readonly<ForecastChartSurfaceProps>) {
  return (
    <figure className="chart-surface" role="region" aria-label={chartSummary}>
      <ResponsiveContainer
        width="100%"
        height={290}
        initialDimension={{ width: 640, height: 290 }}
      >
        <LineChart data={projection} margin={{ top: 18, right: 20, left: 4, bottom: 8 }}>
          <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" />
          <XAxis
            dataKey="dayLabel"
            stroke="var(--text-muted)"
            tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
          />
          <YAxis
            stroke="var(--text-muted)"
            tick={{ fill: 'var(--text-secondary)', fontSize: 12 }}
            allowDecimals={false}
          />
          <Tooltip
            contentStyle={CHART_TOOLTIP_STYLE}
            formatter={(value) => [`${String(value ?? 0)} units`, 'Projected Stock']}
            labelFormatter={(label, payload) => {
              const dateStr = (payload?.[0]?.payload as ProjectionPoint | undefined)?.date;
              return dateStr ? `${String(label)} (${dateStr})` : String(label);
            }}
          />
          <ReferenceLine y={0} stroke="var(--border-strong)" />
          {stockoutPoint ? (
            <ReferenceLine
              x={stockoutPoint.dayLabel}
              stroke="var(--risk-critical-solid)"
              strokeDasharray="4 4"
              label={{
                value: `Stockout (${stockoutPoint.dayLabel})`,
                position: 'top',
                fill: 'var(--risk-critical-text)',
                fontSize: 12,
              }}
            />
          ) : null}
          <Line
            type="monotone"
            dataKey="projectedStock"
            name="Projected Stock"
            stroke="var(--brand-primary)"
            strokeWidth={3}
            dot={{ r: 3, fill: 'var(--brand-primary)' }}
            activeDot={{ r: 6 }}
            isAnimationActive={false}
          />
          {stockoutPoint ? (
            <ReferenceDot
              x={stockoutPoint.dayLabel}
              y={stockoutPoint.projectedStock}
              r={7}
              fill="var(--risk-critical-solid)"
              stroke="#ffffff"
              strokeWidth={2}
            />
          ) : null}
        </LineChart>
      </ResponsiveContainer>
      <figcaption className="sr-only">{chartSummary}</figcaption>
    </figure>
  );
}

