import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import type { Facility, ForecastItem } from '../types';
import { DataTable, type DataTableColumn } from './DataTable';
import { EmptyState } from './EmptyState';
import { CriticalRiskIcon, LowRiskIcon, MediumRiskIcon } from './Icons';

export type FacilitySupplyStatus = 'shortage' | 'surplus' | 'balanced';

export interface FacilityOverviewRow {
  facility: Facility;
  status: FacilitySupplyStatus;
  shortageCount: number;
  minDaysCover: number | null;
}

export interface FacilityMapProps {
  facilities: Facility[];
  forecasts: ForecastItem[];
}

export function classifyFacilityStatus(
  facility: Facility,
  forecasts: ForecastItem[]
): FacilityOverviewRow {
  const facForecasts = forecasts.filter((f) => f.facility_id === facility.facility_id);
  const shortageCount = facForecasts.filter(
    (f) => f.risk_level === 'critical' || f.risk_level === 'high'
  ).length;
  const coverValues = facForecasts
    .map((f) => f.days_to_stockout)
    .filter((d): d is number => d !== null);
  const minDaysCover = coverValues.length > 0 ? Math.min(...coverValues) : null;

  let status: FacilitySupplyStatus = 'balanced';
  if (facility.critical_alerts > 0 || shortageCount > 0) {
    status = 'shortage';
  } else if (
    facForecasts.some((f) => f.days_to_stockout !== null && f.days_to_stockout >= 45) ||
    facility.total_stock_units >= 120
  ) {
    status = 'surplus';
  }

  return {
    facility,
    status,
    shortageCount,
    minDaysCover,
  };
}

function createMarkerBadgeElement(
  shortCode: string,
  status: FacilitySupplyStatus
): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.className = `map-marker-badge map-marker-badge--${status}`;

  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.5');
  svg.setAttribute('aria-hidden', 'true');

  if (status === 'shortage') {
    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute(
      'd',
      'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z'
    );
    const l1 = document.createElementNS(svgNs, 'line');
    l1.setAttribute('x1', '12');
    l1.setAttribute('y1', '9');
    l1.setAttribute('x2', '12');
    l1.setAttribute('y2', '13');
    const l2 = document.createElementNS(svgNs, 'line');
    l2.setAttribute('x1', '12');
    l2.setAttribute('y1', '17');
    l2.setAttribute('x2', '12.01');
    l2.setAttribute('y2', '17');
    svg.append(path, l1, l2);
  } else if (status === 'surplus') {
    const poly = document.createElementNS(svgNs, 'polyline');
    poly.setAttribute('points', '20 6 9 17 4 12');
    svg.append(poly);
  } else {
    const circle = document.createElementNS(svgNs, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '9');
    svg.append(circle);
  }

  const labelSpan = document.createElement('span');
  labelSpan.textContent = shortCode;
  wrapper.append(svg, labelSpan);
  return wrapper;
}

function appendPopupMetricLine(
  parent: HTMLElement,
  label: string,
  value: string,
  boldValue = true
): void {
  const row = document.createElement('div');
  row.textContent = label;
  if (boldValue) {
    const strong = document.createElement('strong');
    strong.textContent = value;
    row.append(strong);
  } else {
    row.append(document.createTextNode(value));
  }
  parent.append(row);
}

function createFacilityPopupElement(row: FacilityOverviewRow): HTMLDivElement {
  const { facility, status, shortageCount, minDaysCover } = row;
  const statusLabel =
    status === 'shortage' ? 'Shortage' : status === 'surplus' ? 'Surplus' : 'Balanced';

  const container = document.createElement('div');
  container.style.minWidth = '190px';
  container.style.fontFamily = 'sans-serif';
  container.style.lineHeight = '1.45';

  const heading = document.createElement('strong');
  heading.textContent = facility.name;
  container.append(heading);

  appendPopupMetricLine(container, 'Status: ', statusLabel);
  appendPopupMetricLine(
    container,
    'Total Stock: ',
    `${facility.total_stock_units} units`
  );
  appendPopupMetricLine(container, 'Shortage Risks: ', String(shortageCount));
  appendPopupMetricLine(
    container,
    'Min Cover: ',
    minDaysCover !== null ? `${minDaysCover} days` : 'N/A'
  );
  appendPopupMetricLine(
    container,
    'Storage: ',
    facility.cold_chain ? 'Cold-Chain (2-8°C)' : 'Ambient Only',
    false
  );

  return container;
}

function StatusPill({ status }: { status: FacilitySupplyStatus }) {
  if (status === 'shortage') {
    return (
      <span className="facility-status-pill facility-status-pill--shortage">
        <CriticalRiskIcon />
        <span>Shortage</span>
      </span>
    );
  }
  if (status === 'surplus') {
    return (
      <span className="facility-status-pill facility-status-pill--surplus">
        <LowRiskIcon />
        <span>Surplus</span>
      </span>
    );
  }
  return (
    <span className="facility-status-pill facility-status-pill--balanced">
      <MediumRiskIcon />
      <span>Balanced</span>
    </span>
  );
}

const TABLE_COLUMNS: DataTableColumn<FacilityOverviewRow>[] = [
  {
    key: 'name',
    header: 'Facility',
    isRowHeader: true,
    sortable: true,
    sortValue: (row) => row.facility.name,
    render: (row) => (
      <div>
        <strong>{row.facility.name}</strong>
        <div className="matrix-med-sub">
          {row.facility.region} · {row.facility.facility_type.replace('_', ' ')}
        </div>
      </div>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    sortable: true,
    sortValue: (row) => row.status,
    render: (row) => <StatusPill status={row.status} />,
  },
  {
    key: 'stock',
    header: 'Total Stock',
    align: 'right',
    sortable: true,
    sortValue: (row) => row.facility.total_stock_units,
    render: (row) => `${row.facility.total_stock_units} units`,
  },
  {
    key: 'shortageCount',
    header: 'Shortage Alerts',
    align: 'right',
    sortable: true,
    sortValue: (row) => row.shortageCount,
    render: (row) => row.shortageCount,
  },
  {
    key: 'coldChain',
    header: 'Cold Chain',
    render: (row) => (row.facility.cold_chain ? '2-8°C Capable' : 'Ambient'),
  },
  {
    key: 'coords',
    header: 'Coordinates',
    render: (row) => (
      <span className="mono-code">
        {row.facility.lat.toFixed(3)}, {row.facility.lng.toFixed(3)}
      </span>
    ),
  },
];

export function FacilityMap({ facilities, forecasts }: FacilityMapProps) {
  const [viewMode, setViewMode] = useState<'map' | 'table'>('map');
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);

  const facilityRows = useMemo(
    () => facilities.map((fac) => classifyFacilityStatus(fac, forecasts)),
    [facilities, forecasts]
  );

  useEffect(() => {
    if (viewMode !== 'map' || !mapContainerRef.current || facilityRows.length === 0) {
      return;
    }

    const container = mapContainerRef.current;
    let map: L.Map | null = null;

    try {
      map = L.map(container, {
        zoomControl: true,
        attributionControl: true,
        keyboard: true,
      });
      mapInstanceRef.current = map;

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 18,
        referrerPolicy: 'strict-origin-when-cross-origin',
      }).addTo(map);

      const latLngs: L.LatLngTuple[] = [];

      for (const row of facilityRows) {
        const { facility, status } = row;
        const pos: L.LatLngTuple = [facility.lat, facility.lng];
        latLngs.push(pos);

        const shortCode = facility.facility_id.replace('FAC-', '');
        const statusLabel =
          status === 'shortage'
            ? 'Shortage'
            : status === 'surplus'
              ? 'Surplus'
              : 'Balanced';

        const icon = L.divIcon({
          className: '',
          html: createMarkerBadgeElement(shortCode, status),
          iconSize: [54, 28],
          iconAnchor: [27, 14],
        });

        L.marker(pos, {
          icon,
          title: `${facility.name} (${statusLabel})`,
          alt: `${facility.name} (${statusLabel})`,
          keyboard: true,
        })
          .bindPopup(createFacilityPopupElement(row))
          .addTo(map);
      }

      if (latLngs.length === 1) {
        map.setView(latLngs[0], 11);
      } else {
        map.fitBounds(L.latLngBounds(latLngs), {
          padding: [36, 36],
          maxZoom: 11,
        });
      }
    } catch {
      // jsdom environments without layout bounds may fail tile/bounds geometry
    }

    return () => {
      try {
        map?.remove();
      } catch {
        // Ignore cleanup errors on unlaid-out containers
      }
      mapInstanceRef.current = null;
    };
  }, [facilityRows, viewMode]);

  if (facilities.length === 0) {
    return (
      <section className="panel-card" aria-labelledby="facility-map-title">
        <h2 id="facility-map-title" className="panel-title">
          Facility Inventory Overview
        </h2>
        <EmptyState
          title="No facilities found"
          description="Facility locations and status summaries will appear once scenario data loads."
        />
      </section>
    );
  }

  const shortageTotal = facilityRows.filter((r) => r.status === 'shortage').length;
  const surplusTotal = facilityRows.filter((r) => r.status === 'surplus').length;
  const mapAriaSummary = `Facility inventory map displaying ${facilityRows.length} facilities: ${shortageTotal} experiencing shortage risk and ${surplusTotal} holding surplus stock.`;

  return (
    <section className="panel-card" aria-labelledby="facility-map-title">
      <div className="panel-header">
        <div>
          <h2 id="facility-map-title" className="panel-title">
            Facility Inventory Overview
          </h2>
          <p className="panel-description">
            Geographic status across facilities with popup summaries and table
            alternative.
          </p>
        </div>

        <div
          className="view-toggle"
          role="group"
          aria-label="Facility overview display mode"
        >
          <button
            type="button"
            className="view-toggle-btn"
            aria-pressed={viewMode === 'map'}
            onClick={() => setViewMode('map')}
          >
            Map view
          </button>
          <button
            type="button"
            className="view-toggle-btn"
            aria-pressed={viewMode === 'table'}
            onClick={() => setViewMode('table')}
          >
            Table alternative
          </button>
        </div>
      </div>

      <div className="map-legend" aria-label="Facility status legend">
        <span className="map-legend-item">
          <StatusPill status="shortage" />
          <span>Critical/high shortage alert</span>
        </span>
        <span className="map-legend-item">
          <StatusPill status="surplus" />
          <span>Surplus donor capacity</span>
        </span>
        <span className="map-legend-item">
          <StatusPill status="balanced" />
          <span>Stable cover</span>
        </span>
      </div>

      {viewMode === 'map' ? (
        <figure role="region" aria-label={mapAriaSummary} style={{ margin: 0 }}>
          <div
            ref={mapContainerRef}
            className="facility-map-canvas"
            data-testid="facility-map-canvas"
          />
          <figcaption className="sr-only">{mapAriaSummary}</figcaption>
        </figure>
      ) : (
        <DataTable
          caption="Facility Inventory Overview Table"
          captionSubtitle="Accessible text table alternative for facility map markers"
          columns={TABLE_COLUMNS}
          rows={facilityRows}
          getRowKey={(row) => row.facility.facility_id}
        />
      )}
    </section>
  );
}
