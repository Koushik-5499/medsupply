import { useEffect, useRef, type RefObject } from 'react';
import L from 'leaflet';
import {
  createFacilityPopupElement,
  createMarkerBadgeElement,
  FACILITY_STATUS_LABELS,
  type FacilityOverviewRow,
} from '../components/facilityMapHelpers';

function addFacilityMarkers(map: L.Map, rows: FacilityOverviewRow[]): L.LatLngTuple[] {
  const latLngs: L.LatLngTuple[] = [];
  for (const row of rows) {
    const { facility, status } = row;
    const pos: L.LatLngTuple = [facility.lat, facility.lng];
    latLngs.push(pos);

    const shortCode = facility.facility_id.replace('FAC-', '');
    const statusLabel = FACILITY_STATUS_LABELS[status];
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
  return latLngs;
}

function fitMapBounds(map: L.Map, latLngs: L.LatLngTuple[]): void {
  if (latLngs.length === 1) {
    map.setView(latLngs[0], 11);
    return;
  }
  map.fitBounds(L.latLngBounds(latLngs), { padding: [36, 36], maxZoom: 11 });
}

export function useLeafletFacilityMap(
  containerRef: RefObject<HTMLDivElement | null>,
  facilityRows: FacilityOverviewRow[],
  active: boolean
): void {
  const mapInstanceRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!active || !containerRef.current || facilityRows.length === 0) return;

    let map: L.Map | null = null;
    try {
      map = L.map(containerRef.current, {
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

      const latLngs = addFacilityMarkers(map, facilityRows);
      fitMapBounds(map, latLngs);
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
  }, [active, containerRef, facilityRows]);
}

