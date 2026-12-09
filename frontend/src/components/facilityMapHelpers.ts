import type { Facility, ForecastItem } from '../types';

export type FacilitySupplyStatus = 'shortage' | 'surplus' | 'balanced';

export interface FacilityOverviewRow {
  facility: Facility;
  status: FacilitySupplyStatus;
  shortageCount: number;
  minDaysCover: number | null;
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

export function createMarkerBadgeElement(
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

export const FACILITY_STATUS_LABELS: Record<FacilitySupplyStatus, string> = {
  shortage: 'Shortage',
  surplus: 'Surplus',
  balanced: 'Balanced',
};

export function createFacilityPopupElement(row: FacilityOverviewRow): HTMLDivElement {
  const { facility, status, shortageCount, minDaysCover } = row;
  const statusLabel = FACILITY_STATUS_LABELS[status];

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
