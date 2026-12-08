import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import { resetMockStore } from '../api';
import { AppStateProvider } from '../context/AppStateContext';

function renderRoute(path: string) {
  return render(
    <AppStateProvider initialTheme="dark" initialScenario="challenge">
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppStateProvider>
  );
}

describe('ProcurementPage', () => {
  beforeEach(() => {
    resetMockStore();
  });

  it('renders reorder recommendations table with reorder point, quantity, order-by date, lead time, and why', async () => {
    const { container } = renderRoute('/procurement');

    await screen.findByText('Supplier Reorder Recommendations');

    const tableRegion = screen.getByRole('region', {
      name: 'Supplier Reorder Recommendations',
    });
    const rows = within(tableRegion).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(6);

    expect(within(rows[0]).getByText('18 units')).toBeInTheDocument();
    expect(within(rows[0]).getByText('42 units')).toBeInTheDocument();
    expect(within(rows[0]).getByText('2026-12-07')).toBeInTheDocument();
    expect(within(rows[0]).getByText('7 days')).toBeInTheDocument();
    expect(within(rows[0]).getByText(/below reorder point/i)).toBeInTheDocument();

    // Filter to Immediate urgency only, then switch back to Planned
    fireEvent.change(screen.getByLabelText('Order urgency'), {
      target: { value: 'immediate' },
    });
    expect(within(tableRegion).getAllByRole('row').slice(1)).toHaveLength(3);
    fireEvent.change(screen.getByLabelText('Order urgency'), {
      target: { value: 'planned' },
    });
    expect(
      screen.getByText('No reorder recommendations match this urgency')
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Order urgency'), {
      target: { value: 'all' },
    });
    const restoredTable = screen.getByRole('region', {
      name: 'Supplier Reorder Recommendations',
    });
    expect(within(restoredTable).getAllByRole('row').slice(1)).toHaveLength(6);

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('AiInsightsPage', () => {
  beforeEach(() => {
    resetMockStore();
  });

  it('explains selected facility and medicine with ranked factors, Rules badge, and disclaimer', async () => {
    const { container } = renderRoute('/ai-insights');

    await screen.findByLabelText('Facility');

    // Disclaimer always visible
    expect(
      screen.getByText(
        /final clinical, transfer, and procurement decision always belongs to authorised personnel/i
      )
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Facility'), {
      target: { value: 'FAC-A' },
    });
    fireEvent.change(screen.getByLabelText('Medicine'), {
      target: { value: 'MED-X' },
    });
    fireEvent.change(screen.getByLabelText(/Optional question/i), {
      target: { value: 'Why is Facility A at risk?' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Explain' }));

    await waitFor(() => {
      expect(screen.getByText('Decision Explanation')).toBeInTheDocument();
    });

    expect(screen.getByText('Rules')).toBeInTheDocument();
    expect(screen.getByText(/Confidence: 92%/i)).toBeInTheDocument();
    expect(
      screen.getByText(/currently stocks 5 units of Medicine X/i)
    ).toBeInTheDocument();
    expect(screen.getByText('Ranked Contributing Factors')).toBeInTheDocument();
    expect(screen.getByText('Affected Facilities')).toBeInTheDocument();
    expect(screen.getByText('Recommended Actions')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });
});
