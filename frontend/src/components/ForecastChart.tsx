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
    forecasts.at(0) ??
    null
  );
}

function ForecastChartControls({
  activeForecast,
  facilityOptions,
  medicineOptions,
  showTable,
  onSelectFacility,
  onSelectMedicine,
  onToggleTable,
}: Readonly<{
  activeForecast: ForecastItem;
  facilityOptions: { id: string; name: string }[];
  medicineOptions: { id: string; name: string }[];
  showTable: boolean;
  onSelectFacility: (id: string) => void;
  onSelectMedicine: (id: string) => void;
  onToggleTable: () => void;
}>) {
  return (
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
        onClick={onToggleTable}
      >
        {showTable ? 'Hide data table' : 'Show data table'}
      </button>
    </div>
  );
}

function ForecastChartHeader(
  props: Readonly<{
    activeForecast: ForecastItem;
    facilityOptions: { id: string; name: string }[];
    medicineOptions: { id: string; name: string }[];
    showTable: boolean;
    onSelectFacility: (id: string) => void;
    onSelectMedicine: (id: string) => void;
    onToggleTable: () => void;
  }>
) {
  return (
    <div className="panel-header">
      <div>
        <h2 id="forecast-chart-title" className="panel-title">
          Predictive Stockout Forecast
        </h2>
        <p className="panel-description">
          14-day projected stock level with marked stockout threshold.
        </p>
      </div>
      <ForecastChartControls {...props} />
    </div>
  );
}

function useForecastChartOptions(
  forecasts: ForecastItem[],
  selectedFacilityId: string,
  selectedMedicineId: string,
  asOfDate: string
) {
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
  return {
    facilityOptions,
    medicineOptions,
    activeForecast,
    projection,
    stockoutPoint,
  };
}

function EmptyForecastCard() {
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

function ForecastProjectionTable({
  showTable,
  active,
  projection,
}: Readonly<{
  showTable: boolean;
  active: ForecastItem;
  projection: ReturnType<typeof build14DayProjection>;
}>) {
  if (!showTable) return null;
  return (
    <div id="forecast-data-table">
      <DataTable
        caption={`14-Day Stockout Projection — ${active.facility_name} (${active.medicine_name})`}
        columns={FORECAST_TABLE_COLUMNS}
        rows={projection}
        getRowKey={(pt) => pt.dayLabel}
      />
    </div>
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
  const chartData = useForecastChartOptions(
    forecasts,
    selectedFacilityId,
    selectedMedicineId,
    asOfDate
  );
  if (!chartData.activeForecast) {
    return <EmptyForecastCard />;
  }

  const active = chartData.activeForecast;
  return (
    <section className="panel-card" aria-labelledby="forecast-chart-title">
      <ForecastChartHeader
        activeForecast={active}
        facilityOptions={chartData.facilityOptions}
        medicineOptions={chartData.medicineOptions}
        showTable={showTable}
        onSelectFacility={onSelectFacility}
        onSelectMedicine={onSelectMedicine}
        onToggleTable={() => {
          setShowTable((prev) => !prev);
        }}
      />
      <ForecastSummaryStrip forecast={active} />
      <ForecastChartSurface
        projection={chartData.projection}
        stockoutPoint={chartData.stockoutPoint}
        chartSummary={buildForecastSummaryText(active)}
      />
      <ForecastProjectionTable
        showTable={showTable}
        active={active}
        projection={chartData.projection}
      />
    </section>
  );
}
