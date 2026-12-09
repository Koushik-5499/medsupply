import type { ForecastItem } from '../../types';
import type { DataTableColumn } from '../DataTable';

export interface ProjectionPoint {
  day: number;
  dayLabel: string;
  date: string;
  projectedStock: number;
  dailyConsumption: number;
  status: string;
}

const FORECAST_HORIZON_DAYS = 14;
const CRITICAL_BUFFER_DAYS = 3;

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function resolveProjectionStatus(
  projectedStock: number,
  dailyBurn: number,
  alreadyDepleted: boolean
): { status: string; nextDepleted: boolean } {
  if (projectedStock === 0 && dailyBurn > 0) {
    return alreadyDepleted
      ? { status: 'Stocked out', nextDepleted: true }
      : { status: 'Stockout reached', nextDepleted: true };
  }
  const status =
    projectedStock <= dailyBurn * CRITICAL_BUFFER_DAYS ? 'Critical buffer' : 'In stock';
  return { status, nextDepleted: alreadyDepleted };
}

export function build14DayProjection(
  forecast: ForecastItem,
  asOfDate: string
): ProjectionPoint[] {
  const points: ProjectionPoint[] = [];
  let depleted = false;

  for (let day = 0; day <= FORECAST_HORIZON_DAYS; day += 1) {
    const raw = forecast.current_stock - day * forecast.avg_daily_consumption;
    const projectedStock = Math.max(0, Number(raw.toFixed(1)));
    const resolved = resolveProjectionStatus(
      projectedStock,
      forecast.avg_daily_consumption,
      depleted
    );
    depleted = resolved.nextDepleted;

    points.push({
      day,
      dayLabel: `D+${day}`,
      date: addDaysIso(asOfDate, day),
      projectedStock,
      dailyConsumption: forecast.avg_daily_consumption,
      status: resolved.status,
    });
  }
  return points;
}

export function buildForecastSummaryText(activeForecast: ForecastItem): string {
  const outcome =
    activeForecast.days_to_stockout !== null
      ? `Predicted stockout in ${activeForecast.days_to_stockout} days on ${activeForecast.predicted_stockout_date ?? ''}.`
      : 'No stockout predicted within the forecast horizon.';
  return `14-day projected stock line chart for ${activeForecast.facility_name}, ${activeForecast.medicine_name}. Starting stock is ${activeForecast.current_stock} units with average consumption of ${activeForecast.avg_daily_consumption} units per day. ${outcome}`;
}

export const FORECAST_TABLE_COLUMNS: DataTableColumn<ProjectionPoint>[] = [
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

