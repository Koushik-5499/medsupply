import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ConsumptionPoint, ForecastItem } from '../../types';
import { DataTable, type DataTableColumn } from '../DataTable';
import { EmptyState } from '../EmptyState';

export interface ConsumptionTrendChartProps {
  forecast: ForecastItem;
}

const HISTORY_COLUMNS: DataTableColumn<ConsumptionPoint>[] = [
  {
    key: 'date',
    header: 'Date',
    isRowHeader: true,
    sortable: true,
    sortValue: (row) => row.date,
    render: (row) => row.date,
  },
  {
    key: 'units',
    header: 'Units Consumed',
    align: 'right',
    sortable: true,
    sortValue: (row) => row.units_consumed,
    render: (row) => `${row.units_consumed} units`,
  },
];

export function ConsumptionTrendChart({ forecast }: ConsumptionTrendChartProps) {
  const [showTable, setShowTable] = useState(false);

  const history = useMemo(() => {
    if (forecast.history && forecast.history.length > 0) {
      return forecast.history;
    }
    // Fallback single baseline point if history was omitted
    return [
      {
        date: 'Recent average',
        units_consumed: forecast.avg_daily_consumption,
      },
    ];
  }, [forecast]);

  if (history.length === 0) {
    return (
      <EmptyState
        title="No consumption history available"
        description="Upload or select a dataset with historical dispensing records to view the trend chart."
      />
    );
  }

  const totalUnits = history.reduce((sum, pt) => sum + pt.units_consumed, 0);
  const summaryLabel = `Daily consumption trend line chart for ${forecast.facility_name}, ${forecast.medicine_name} over ${history.length} days: total ${totalUnits} units dispensed, averaging ${forecast.avg_daily_consumption} units per day (${forecast.consumption_trend} trend, trailing 14-day average ${forecast.recent_14d_avg}/day).`;

  return (
    <div className="panel-card">
      <div className="panel-header">
        <div>
          <h3 className="panel-title">Historical Consumption Trend</h3>
          <p className="panel-description">
            {history.length}-day dispensing history vs. {forecast.avg_daily_consumption}/day baseline average ({forecast.consumption_trend}).
          </p>
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          aria-expanded={showTable}
          aria-controls="consumption-trend-table"
          onClick={() => setShowTable((prev) => !prev)}
        >
          {showTable ? 'Hide data table' : 'Show data table'}
        </button>
      </div>

      <figure className="chart-surface" role="region" aria-label={summaryLabel}>
        <ResponsiveContainer
          width="100%"
          height={250}
          initialDimension={{ width: 620, height: 250 }}
        >
          <LineChart
            data={history}
            margin={{ top: 14, right: 16, left: 0, bottom: 8 }}
          >
            <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              stroke="var(--text-muted)"
              tick={{ fill: 'var(--text-secondary)', fontSize: 11 }}
              minTickGap={28}
            />
            <YAxis
              stroke="var(--text-muted)"
              tick={{ fill: 'var(--text-secondary)', fontSize: 11 }}
              allowDecimals={false}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                borderRadius: '8px',
                color: 'var(--text-primary)',
              }}
              formatter={(value) => [`${String(value ?? 0)} units`, 'Consumed']}
            />
            <ReferenceLine
              y={forecast.avg_daily_consumption}
              stroke="var(--risk-high-solid)"
              strokeDasharray="4 4"
              label={{
                value: `Avg ${forecast.avg_daily_consumption}/d`,
                position: 'insideTopRight',
                fill: 'var(--risk-high-text)',
                fontSize: 11,
              }}
            />
            <Line
              type="monotone"
              dataKey="units_consumed"
              name="Units Consumed"
              stroke="var(--brand-primary)"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
        <figcaption className="sr-only">{summaryLabel}</figcaption>
      </figure>

      {showTable ? (
        <div id="consumption-trend-table">
          <DataTable
            caption={`Consumption History — ${forecast.facility_name} (${forecast.medicine_name})`}
            columns={HISTORY_COLUMNS}
            rows={history}
            getRowKey={(pt) => pt.date}
            initialSort={{ key: 'date', direction: 'desc' }}
          />
        </div>
      ) : null}
    </div>
  );
}
