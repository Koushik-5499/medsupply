import { useMemo, useState } from 'react';
import type { ForecastItem } from '../types';
import { collectNamedOptions } from '../utils/supplyFormatting';
import { DataTable } from './DataTable';
import { EmptyState } from './EmptyState';
import {
  build14DayProjection,
  buildForecastSummaryText,
  FORECAST_TABLE_COLUMNS,
} from './forecast/forecastChartHelpers';
import {
  ForecastChartSurface,
  ForecastSummaryStrip,
} from './forecast/ForecastChartSurface';
import { SelectField } from './SelectField';

interface ForecastChartProps {
  forecasts: ForecastItem[];
  asOfDate: string;
  selectedFacilityId: string;
  selectedMedicineId: string;
  onSelectFacility: (facilityId: string) => void;
  onSelectMedicine: (medicineId: string) => void;
}

function findActiveForecast(
  forecasts: ForecastItem[],
  selectedFacilityId: string,
  selectedMedicineId: string
): ForecastItem | null {
  return (
    forecasts.find(
      (f) => f.facility_id === selectedFacilityId && f.medicine_id === selectedMedicineId
    ) ??
    forecasts.find((f) => f.facility_id === selectedFacilityId) ??
    forecasts[0] ??
    null
  );
}

export function ForecastChart({
  forecasts,
  asOfDate,
  selectedFacilityId,
  selectedMedicineId,
  onSelectFacility,
  onSelectMedicine,
}: Readonly<ForecastChartProps>) {
  const [showTable, setShowTable] = useState(false);

  const facilityOptions = useMemo(
    () =>
      collectNamedOptions(
        forecasts,
        (f) => f.facility_id,
        (f) => f.facility_name
      ),
    [forecasts]
  );

  const medicineOptions = useMemo(() => {
    const scoped = forecasts.filter((f) => f.facility_id === selectedFacilityId);
    return collectNamedOptions(
      scoped.length > 0 ? scoped : forecasts,
      (f) => f.medicine_id,
      (f) => f.medicine_name
    );
  }, [forecasts, selectedFacilityId]);

  const activeForecast = useMemo(
    () => findActiveForecast(forecasts, selectedFacilityId, selectedMedicineId),
    [forecasts, selectedFacilityId, selectedMedicineId]
  );

  const projection = useMemo(
    () => (activeForecast ? build14DayProjection(activeForecast, asOfDate) : []),
    [activeForecast, asOfDate]
  );

  const stockoutPoint = useMemo(
    () => projection.find((pt) => pt.status === 'Stockout reached') ?? null,
    [projection]
  );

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

  const chartSummary = buildForecastSummaryText(activeForecast);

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
          <SelectField
            id="forecast-facility-select"
            label="Facility"
            value={activeForecast.facility_id}
            options={facilityOptions}
            onChange={onSelectFacility}
          />
          <SelectField
            id="forecast-medicine-select"
            label="Medicine"
            value={activeForecast.medicine_id}
            options={medicineOptions}
            onChange={onSelectMedicine}
          />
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

      <ForecastSummaryStrip forecast={activeForecast} />
      <ForecastChartSurface
        projection={projection}
        stockoutPoint={stockoutPoint}
        chartSummary={chartSummary}
      />

      {showTable ? (
        <div id="forecast-data-table">
          <DataTable
            caption={`14-Day Stockout Projection — ${activeForecast.facility_name} (${activeForecast.medicine_name})`}
            columns={FORECAST_TABLE_COLUMNS}
            rows={projection}
            getRowKey={(pt) => pt.dayLabel}
          />
        </div>
      ) : null}
    </section>
  );
}
