import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import { resetMockStore } from '../api';
import { AppStateProvider } from '../context/AppStateContext';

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

  it('renders urgency-sorted forecasts and opens detail drawer with trend chart on row click', async () => {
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
    expect(
      screen.getByText(/Consumption History — Facility A/i)
    ).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it('switches to Expiry Risk tab and displays at-risk batches and suggested actions', async () => {
    const { container } = renderPredictions();

    const expiryTab = await screen.findByRole('tab', { name: /Expiry Risk/i });
    fireEvent.click(expiryTab);
    expect(expiryTab).toHaveAttribute('aria-selected', 'true');

    expect(screen.getByText('Batches at Risk of Expiry')).toBeInTheDocument();
    expect(screen.getByText('BAT-BX-01')).toBeInTheDocument();
    expect(screen.getByText('15 / 45')).toBeInTheDocument();
    expect(screen.getByText('15d')).toBeInTheDocument();
    expect(screen.getAllByText('Transfer').length).toBeGreaterThanOrEqual(1);

    expect(await axe(container)).toHaveNoViolations();
  });
});
