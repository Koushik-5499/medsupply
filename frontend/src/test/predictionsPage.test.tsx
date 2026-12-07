import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import { resetMockStore } from '../api';
import { ExpiryTabPanel } from '../components/predictions/ExpiryTabPanel';
import { ForecastDetailDrawer } from '../components/predictions/ForecastDetailDrawer';
import { AppStateProvider } from '../context/AppStateContext';
import type { ExpiryResponse, ForecastItem } from '../types';

function renderPredictions() {
  return render(
    <AppStateProvider initialTheme="dark" initialScenario="challenge">
      <MemoryRouter initialEntries={['/predictions']}>
        <AppRoutes />
      </MemoryRouter>
    </AppStateProvider>
  );
}

describe('PredictionsPage & ExpiryTabPanel', () => {
  beforeEach(() => {
    resetMockStore();
  });

  it('renders urgency-sorted forecasts and opens/dismisses detail drawer cleanly', async () => {
    const { container } = renderPredictions();

    await screen.findByText('Stockout Predictions by Urgency');

    const tableRegion = screen.getByRole('region', {
      name: 'Stockout Predictions by Urgency',
    });
    const rows = within(tableRegion).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(9);

    // First row must be highest urgency: Facility A / Medicine X / 4d / Critical
    expect(within(rows[0]).getByText(/Facility A/i)).toBeInTheDocument();
    expect(within(rows[0]).getByText('Medicine X')).toBeInTheDocument();
    expect(within(rows[0]).getByText('4d')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Critical')).toBeInTheDocument();
    expect(within(rows[0]).getByText('92%')).toBeInTheDocument();

    // Click row to open detail drawer
    fireEvent.click(rows[0]);
    expect(
      await screen.findByRole('heading', {
        name: /Medicine X — Facility A — Primary Health Clinic/i,
      })
    ).toBeInTheDocument();
    expect(screen.getByText('Historical Consumption Trend')).toBeInTheDocument();
    expect(
      screen.getByRole('region', {
        name: /Daily consumption trend line chart for Facility A/i,
      })
    ).toBeInTheDocument();

    // Open data table alternative inside consumption trend chart
    fireEvent.click(screen.getByRole('button', { name: 'Show data table' }));
    expect(screen.getByText(/Consumption History — Facility A/i)).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();

    // Pressing Escape dismisses the forecast detail drawer
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      screen.queryByRole('heading', {
        name: /Medicine X — Facility A — Primary Health Clinic/i,
      })
    ).not.toBeInTheDocument();
  });

  it('supports WAI-ARIA arrow, Home, and End keyboard tab switching and shows at-risk batches', async () => {
    const { container } = renderPredictions();

    const predictionsTab = await screen.findByRole('tab', {
      name: /Stockout Predictions/i,
    });
    const expiryTab = screen.getByRole('tab', { name: /Expiry Risk/i });
    expect(predictionsTab).toHaveAttribute('aria-selected', 'true');
    expect(expiryTab).toHaveAttribute('tabindex', '-1');

    fireEvent.keyDown(predictionsTab, { key: 'ArrowRight' });
    expect(expiryTab).toHaveAttribute('aria-selected', 'true');
    expect(expiryTab).toHaveFocus();

    expect(screen.getByText('Batches at Risk of Expiry')).toBeInTheDocument();
    expect(screen.getByText('BAT-BX-01')).toBeInTheDocument();
    expect(screen.getByText('15 / 45')).toBeInTheDocument();
    expect(screen.getByText('15d')).toBeInTheDocument();
    expect(screen.getAllByText('Transfer').length).toBeGreaterThanOrEqual(1);

    fireEvent.keyDown(expiryTab, { key: 'Home' });
    expect(predictionsTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(predictionsTab, { key: 'End' });
    expect(expiryTab).toHaveAttribute('aria-selected', 'true');

    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders ExpiryTabPanel action tags (Prioritise use, Discount, Return) and empty state', async () => {
    const sampleExpiry: ExpiryResponse = {
      scenario: 'challenge',
      as_of_date: '2026-12-07',
      horizon_days: 30,
      summary: {
        at_risk_batches: 3,
        total_units_likely_to_expire: 19,
        estimated_wastage_value_usd: 11.5,
      },
      batches: [
        {
          batch_id: 'B-PRIO',
          facility_id: 'FAC-A',
          facility_name: 'Facility A',
          medicine_id: 'MED-X',
          medicine_name: 'Med X',
          quantity: 12,
          expiry_date: '2026-12-14',
          days_to_expiry: 7,
          avg_daily_consumption: 2,
          projected_usage_before_expiry: 12,
          units_likely_to_expire: 0,
          risk_level: 'high',
          estimated_wastage_value_usd: 0,
          suggested_action: 'FEFO prioritise local dispensing before expiry.',
        },
        {
          batch_id: 'B-DISC',
          facility_id: 'FAC-B',
          facility_name: 'Facility B',
          medicine_id: 'MED-Y',
          medicine_name: 'Med Y',
          quantity: 20,
          expiry_date: '2026-12-16',
          days_to_expiry: 9,
          avg_daily_consumption: 1.5,
          projected_usage_before_expiry: 14,
          units_likely_to_expire: 6,
          risk_level: 'high',
          estimated_wastage_value_usd: 3.5,
          suggested_action: 'Discount excess near-expiry stock cleanly.',
        },
        {
          batch_id: 'B-RET',
          facility_id: 'FAC-C',
          facility_name: 'Facility C',
          medicine_id: 'MED-Z',
          medicine_name: 'Med Z',
          quantity: 15,
          expiry_date: '2026-12-27',
          days_to_expiry: 20,
          avg_daily_consumption: 0.1,
          projected_usage_before_expiry: 2,
          units_likely_to_expire: 13,
          risk_level: 'medium',
          estimated_wastage_value_usd: 8.0,
          suggested_action: 'Return unopened surplus packs to regional depot.',
        },
      ],
    };

    const { rerender, container } = render(<ExpiryTabPanel expiry={sampleExpiry} />);
    expect(screen.getByText('Prioritise use')).toBeInTheDocument();
    expect(screen.getByText('Discount')).toBeInTheDocument();
    expect(screen.getByText('Return')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    rerender(
      <ExpiryTabPanel
        expiry={{
          ...sampleExpiry,
          summary: {
            at_risk_batches: 0,
            total_units_likely_to_expire: 0,
            estimated_wastage_value_usd: 0,
          },
          batches: [],
        }}
      />
    );
    expect(screen.getByText('No batches nearing expiry')).toBeInTheDocument();
  });

  it('renders ForecastDetailDrawer fallback baseline when consumption history is absent', () => {
    const forecast: ForecastItem = {
      facility_id: 'FAC-Z',
      facility_name: 'Remote Clinic',
      medicine_id: 'MED-Z',
      medicine_name: 'ORS Sachets',
      current_stock: 40,
      avg_daily_consumption: 0,
      recent_14d_avg: 0,
      consumption_trend: 'stable',
      days_to_stockout: null,
      predicted_stockout_date: null,
      risk_level: 'low',
      confidence: 0.25,
      history_days_used: 0,
      projected_consumption_30d: 0,
    };

    render(<ForecastDetailDrawer forecast={forecast} onClose={() => undefined} />);
    expect(screen.getByText('Unlimited')).toBeInTheDocument();
    expect(screen.getByText('N/A')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show data table' })).toBeInTheDocument();
  });
});
