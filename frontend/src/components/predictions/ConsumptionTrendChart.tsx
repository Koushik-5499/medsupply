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
import { CHART_TOOLTIP_STYLE } from '../chartTheme';
import { DataTable, type DataTableColumn } from '../DataTable';

interface ConsumptionTrendChartProps {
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

function TrendChartAxes({ avgDaily }: Readonly<{ avgDaily: number }>) {
  return (
    <>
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
        contentStyle={CHART_TOOLTIP_STYLE}
        formatter={(value) => [`${String(value ?? 0)} units`, 'Consumed']}
      />
      <ReferenceLine
        y={avgDaily}
        stroke="var(--risk-high-solid)"
        strokeDasharray="4 4"
        label={{
          value: `Avg ${avgDaily}/d`,
          position: 'insideTopRight',
          fill: 'var(--risk-high-text)',
          fontSize: 11,
        }}
      />
    </>
  );
}

function TrendChartSurface({
  history,
  avgDaily,
  summaryLabel,
}: Readonly<{
  history: ConsumptionPoint[];
  avgDaily: number;
  summaryLabel: string;
}>) {
  return (
    <figure className="chart-surface" role="region" aria-label={summaryLabel}>
      <ResponsiveContainer
        width="100%"
        height={250}
        initialDimension={{ width: 620, height: 250 }}
      >
        <LineChart data={history} margin={{ top: 14, right: 16, left: 0, bottom: 8 }}>
          <TrendChartAxes avgDaily={avgDaily} />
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
  );
}

function TrendChartHeader({
  forecast,
  historyCount,
  showTable,
  onToggle,
}: Readonly<{
  forecast: ForecastItem;
  historyCount: number;
  showTable: boolean;
  onToggle: () => void;
}>) {
  return (
    <div className="panel-header">
      <div>
        <h3 className="panel-title">Historical Consumption Trend</h3>
        <p className="panel-description">
          {historyCount}-day dispensing history vs. {forecast.avg_daily_consumption}
          /day baseline average ({forecast.consumption_trend}).
        </p>
      </div>
      <button
        type="button"
        className="btn btn-secondary"
        aria-expanded={showTable}
        aria-controls="consumption-trend-table"
        onClick={onToggle}
      >
        {showTable ? 'Hide data table' : 'Show data table'}
      </button>
    </div>
  );
}

export function ConsumptionTrendChart({
  forecast,
}: Readonly<ConsumptionTrendChartProps>) {
  const [showTable, setShowTable] = useState(false);
  const history = useMemo<ConsumptionPoint[]>(() => {
    if (forecast.history && forecast.history.length > 0) {
      return forecast.history;
    }
    return [{ date: 'Recent average', units_consumed: forecast.avg_daily_consumption }];
  }, [forecast]);
  const totalUnits = history.reduce((sum, pt) => sum + pt.units_consumed, 0);
  const summaryLabel = `Daily consumption trend line chart for ${forecast.facility_name}, ${forecast.medicine_name} over ${history.length} days: total ${totalUnits} units dispensed, averaging ${forecast.avg_daily_consumption} units per day (${forecast.consumption_trend} trend, trailing 14-day average ${forecast.recent_14d_avg}/day).`;

  return (
    <div className="panel-card">
      <TrendChartHeader
        forecast={forecast}
        historyCount={history.length}
        showTable={showTable}
        onToggle={() => {
          setShowTable((prev) => !prev);
        }}
      />
      <TrendChartSurface
        history={history}
        avgDaily={forecast.avg_daily_consumption}
        summaryLabel={summaryLabel}
      />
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
