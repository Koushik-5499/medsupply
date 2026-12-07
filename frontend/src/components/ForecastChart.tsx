import { useMemo, useState } from 'react';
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
import type { ForecastItem } from '../types';
import { DataTable, type DataTableColumn } from './DataTable';
import { EmptyState } from './EmptyState';
import { RiskBadge } from './RiskBadge';

export interface ForecastChartProps {
  forecasts: ForecastItem[];
  asOfDate: string;
  selectedFacilityId: string;
  selectedMedicineId: string;
  onSelectFacility: (facilityId: string) => void;
  onSelectMedicine: (medicineId: string) => void;
}

interface ProjectionPoint {
  day: number;
  dayLabel: string;
  date: string;
  projectedStock: number;
  dailyConsumption: number;
  status: string;
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function build14DayProjection(
  forecast: ForecastItem,
  asOfDate: string
): ProjectionPoint[] {
  const points: ProjectionPoint[] = [];
  let stockoutMarked = false;

  for (let day = 0; day <= 14; day += 1) {
    const raw = forecast.current_stock - day * forecast.avg_daily_consumption;
    const projectedStock = Math.max(0, Number(raw.toFixed(1)));
    let status = 'In stock';

    if (projectedStock === 0 && forecast.avg_daily_consumption > 0) {
      if (!stockoutMarked) {
        status = 'Stockout reached';
        stockoutMarked = true;
      } else {
        status = 'Stocked out';
      }
    } else if (projectedStock <= forecast.avg_daily_consumption * 3) {
      status = 'Critical buffer';
    }

    points.push({
      day,
      dayLabel: `D+${day}`,
      date: addDaysIso(asOfDate, day),
      projectedStock,
      dailyConsumption: forecast.avg_daily_consumption,
      status,
    });
  }

  return points;
}

const TABLE_COLUMNS: DataTableColumn<ProjectionPoint>[] = [
  {
    key: 'dayLabel',
    header: 'Day',
    isRowHeader: true,
    sortable: true,
    sortValue: (row) => row.day,
    render: (row) => row.dayLabel,
  },
  {
    key: 'date',
    header: 'Date',
    sortable: true,
    sortValue: (row) => row.date,
    render: (row) => row.date,
  },
  {
    key: 'projectedStock',
    header: 'Projected Stock',
    align: 'right',
    sortable: true,
    sortValue: (row) => row.projectedStock,
    render: (row) => `${row.projectedStock} units`,
  },
  {
    key: 'dailyConsumption',
    header: 'Daily Burn',
    align: 'right',
    render: (row) => `${row.dailyConsumption}/day`,
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => row.status,
  },
];

export function ForecastChart({
  forecasts,
  asOfDate,
  selectedFacilityId,
  selectedMedicineId,
  onSelectFacility,
  onSelectMedicine,
}: ForecastChartProps) {
  const [showTable, setShowTable] = useState(false);

  const facilityOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const f of forecasts) {
      if (!seen.has(f.facility_id)) {
        seen.set(f.facility_id, f.facility_name);
      }
    }
    return Array.from(seen.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [forecasts]);

  const medicineOptions = useMemo(() => {
    const scoped = forecasts.filter((f) => f.facility_id === selectedFacilityId);
    const seen = new Map<string, string>();
    for (const f of scoped.length > 0 ? scoped : forecasts) {
      if (!seen.has(f.medicine_id)) {
        seen.set(f.medicine_id, f.medicine_name);
      }
    }
    return Array.from(seen.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [forecasts, selectedFacilityId]);

  const activeForecast = useMemo(() => {
    return (
      forecasts.find(
        (f) =>
          f.facility_id === selectedFacilityId &&
          f.medicine_id === selectedMedicineId
      ) ??
      forecasts.find((f) => f.facility_id === selectedFacilityId) ??
      forecasts[0] ??
      null
    );
  }, [forecasts, selectedFacilityId, selectedMedicineId]);

  const projection = useMemo(() => {
    if (!activeForecast) return [];
    return build14DayProjection(activeForecast, asOfDate);
  }, [activeForecast, asOfDate]);

  const stockoutPoint = useMemo(() => {
    return projection.find((pt) => pt.status === 'Stockout reached') ?? null;
  }, [projection]);

  if (!activeForecast) {
    return (
      <section className="panel-card" aria-labelledby="forecast-chart-title">
        <h2 id="forecast-chart-title" className="panel-title">
          Predictive Stockout Forecast
        </h2>
        <EmptyState
          title="No forecast data available"
          description="Select a scenario or upload inventory records to project 14-day stock levels."
        />
      </section>
    );
  }

  const chartSummary = `14-day projected stock line chart for ${activeForecast.facility_name}, ${activeForecast.medicine_name}. Starting stock is ${activeForecast.current_stock} units with average consumption of ${activeForecast.avg_daily_consumption} units per day. ${
    activeForecast.days_to_stockout !== null
      ? `Predicted stockout in ${activeForecast.days_to_stockout} days on ${activeForecast.predicted_stockout_date}.`
      : 'No stockout predicted within the forecast horizon.'
  }`;

  return (
    <section className="panel-card" aria-labelledby="forecast-chart-title">
      <div className="panel-header">
        <div>
          <h2 id="forecast-chart-title" className="panel-title">
            Predictive Stockout Forecast
          </h2>
          <p className="panel-description">
            14-day projected stock level with marked stockout threshold.
          </p>
        </div>

        <div className="panel-controls">
          <div className="field-group">
            <label htmlFor="forecast-facility-select" className="field-label">
              Facility
            </label>
            <select
              id="forecast-facility-select"
              className="field-control"
              value={activeForecast.facility_id}
              onChange={(e) => onSelectFacility(e.target.value)}
            >
              {facilityOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="forecast-medicine-select" className="field-label">
              Medicine
            </label>
            <select
              id="forecast-medicine-select"
              className="field-control"
              value={activeForecast.medicine_id}
              onChange={(e) => onSelectMedicine(e.target.value)}
            >
              {medicineOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            aria-expanded={showTable}
            aria-controls="forecast-data-table"
            onClick={() => setShowTable((prev) => !prev)}
          >
            {showTable ? 'Hide data table' : 'Show data table'}
          </button>
        </div>
      </div>

      <div className="chart-summary-strip">
        <div className="chart-summary-metrics">
          <span>
            Stock: <strong>{activeForecast.current_stock} units</strong>
          </span>
          <span>
            Burn: <strong>{activeForecast.avg_daily_consumption}/day</strong>
          </span>
          <span>
            Cover:{' '}
            <strong>
              {activeForecast.days_to_stockout !== null
                ? `${activeForecast.days_to_stockout} days`
                : 'Unlimited'}
            </strong>
          </span>
          <span>
            Stockout Date:{' '}
            <strong>
              {activeForecast.predicted_stockout_date ?? 'Not within horizon'}
            </strong>
          </span>
        </div>
        <RiskBadge level={activeForecast.risk_level} />
      </div>

      <figure
        className="chart-surface"
        role="region"
        aria-label={chartSummary}
      >
        <ResponsiveContainer
          width="100%"
          height={290}
          initialDimension={{ width: 640, height: 290 }}
        >
          <LineChart
            data={projection}
            margin={{ top: 18, right: 20, left: 4, bottom: 8 }}
          >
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
              contentStyle={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                borderRadius: '8px',
                color: 'var(--text-primary)',
              }}
              formatter={(value) => [`${String(value ?? 0)} units`, 'Projected Stock']}
              labelFormatter={(label, payload) => {
                const dateStr = payload?.[0]?.payload?.date;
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

      {showTable ? (
        <div id="forecast-data-table">
          <DataTable
            caption={`14-Day Stockout Projection — ${activeForecast.facility_name} (${activeForecast.medicine_name})`}
            columns={TABLE_COLUMNS}
            rows={projection}
            getRowKey={(pt) => pt.dayLabel}
          />
        </div>
      ) : null}
    </section>
  );
}
