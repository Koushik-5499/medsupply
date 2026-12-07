import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import { resetMockStore } from '../api';
import { AppStateProvider } from '../context/AppStateContext';
import type { ScenarioId } from '../types';

function renderDashboard(scenario: ScenarioId = 'challenge') {
  return render(
    <AppStateProvider initialTheme="dark" initialScenario={scenario}>
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    </AppStateProvider>
  );
}

describe('DashboardPage', () => {
  beforeEach(() => {
    resetMockStore();
  });

  it('renders the 4 KPI stat cards for Challenge Example and updates for Extended', async () => {
    const { container } = renderDashboard('challenge');

    await screen.findByText('Predictive Stockout Forecast');

    const statsSection = screen.getByRole('region', {
      name: 'Key supply metrics',
    });
    const cards = within(statsSection).getAllByRole('article');
    expect(cards).toHaveLength(4);

    expect(within(cards[0]).getByText('Total Medicines Tracked')).toBeInTheDocument();
    expect(within(cards[0]).getByText('3')).toBeInTheDocument();

    expect(within(cards[1]).getByText('At Risk of Stockout')).toBeInTheDocument();
    expect(within(cards[1]).getByText('1')).toBeInTheDocument();

    expect(within(cards[2]).getByText('Expiring Soon')).toBeInTheDocument();
    expect(within(cards[2]).getByText('3')).toBeInTheDocument();

    expect(within(cards[3]).getByText('Suggested Transfers')).toBeInTheDocument();
    expect(within(cards[3]).getByText('3')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();

    // Switch to Extended scenario via topbar switcher
    fireEvent.click(screen.getByRole('button', { name: 'Extended' }));
    await waitFor(() => {
      expect(within(cards[0]).getByText('12')).toBeInTheDocument();
    });
    expect(within(cards[1]).getByText('5')).toBeInTheDocument();
    expect(within(cards[2]).getByText('6')).toBeInTheDocument();
    expect(within(cards[3]).getByText('9')).toBeInTheDocument();
  });

  it('supports ForecastChart facility/medicine toggles, aria summary, and data table alternative', async () => {
    const { container } = renderDashboard('challenge');

    await screen.findByText('Predictive Stockout Forecast');

    const chartRegion = screen.getByRole('region', {
      name: /14-day projected stock line chart for Facility A/i,
    });
    expect(chartRegion).toBeInTheDocument();

    // Open data table alternative
    const tableToggleBtn = screen.getByRole('button', {
      name: 'Show data table',
    });
    fireEvent.click(tableToggleBtn);
    expect(tableToggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(
      screen.getByText(/14-Day Stockout Projection — Facility A/i)
    ).toBeInTheDocument();
    expect(screen.getByText('Stockout reached')).toBeInTheDocument();

    // Switch facility selector to Facility B
    const facilitySelect = screen.getByLabelText('Facility');
    fireEvent.change(facilitySelect, { target: { value: 'FAC-B' } });

    await waitFor(() => {
      expect(
        screen.getByRole('region', {
          name: /14-day projected stock line chart for Facility B/i,
        })
      ).toBeInTheDocument();
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders Leaflet Facility Map with accessible table alternative and top 3 AI recommendations', async () => {
    const { container } = renderDashboard('challenge');

    await screen.findByText('Facility Inventory Overview');
    expect(screen.getByTestId('facility-map-canvas')).toBeInTheDocument();

    // Switch to table alternative for map
    fireEvent.click(screen.getByRole('button', { name: 'Table alternative' }));
    expect(
      screen.getByText('Facility Inventory Overview Table')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('cell', { name: /105 units/i })
    ).toBeInTheDocument();

    // Verify top 3 AI recommendation cards and navigation links
    expect(screen.getByText('Prevent Stockout')).toBeInTheDocument();
    expect(screen.getByText('Redistribute')).toBeInTheDocument();
    expect(screen.getByText('Procure')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'View predictions' })).toHaveAttribute(
      'href',
      '/predictions'
    );
    expect(screen.getByRole('link', { name: 'Review transfers' })).toHaveAttribute(
      'href',
      '/redistribution'
    );
    expect(screen.getByRole('link', { name: 'Open procurement' })).toHaveAttribute(
      'href',
      '/procurement'
    );

    expect(await axe(container)).toHaveNoViolations();
  });
});
