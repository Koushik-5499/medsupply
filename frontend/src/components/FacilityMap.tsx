import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import type { Facility, ForecastItem } from '../types';
import { DataTable, type DataTableColumn } from './DataTable';
import { EmptyState } from './EmptyState';
import {
  classifyFacilityStatus,
  createFacilityPopupElement,
  createMarkerBadgeElement,
  type FacilityOverviewRow,
  type FacilitySupplyStatus,
} from './facilityMapHelpers';
import { CriticalRiskIcon, LowRiskIcon, MediumRiskIcon } from './Icons';

interface FacilityMapProps {
  facilities: Facility[];
  forecasts: ForecastItem[];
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
