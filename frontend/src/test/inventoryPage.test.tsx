import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import { resetMockStore } from '../api';
import { AppStateProvider } from '../context/AppStateContext';

function renderInventory() {
  return render(
    <AppStateProvider initialTheme="dark" initialScenario="challenge">
      <MemoryRouter initialEntries={['/inventory']}>
        <AppRoutes />
      </MemoryRouter>
    </AppStateProvider>
  );
}

describe('InventoryPage', () => {
  beforeEach(() => {
    resetMockStore();
  });

  it('reproduces the Challenge Example Facility x Medicine matrix with low/surplus indicators', async () => {
    const { container } = renderInventory();

    await screen.findByText(/Facility × Medicine Stock Matrix/i);

    const matrixRegion = screen.getByRole('region', {
      name: 'Facility by Medicine inventory matrix',
    });
    const rows = within(matrixRegion).getAllByRole('row');
    // 1 header row + 3 medicine rows (X, Y, Z)
    expect(rows).toHaveLength(4);

    // Medicine X: A=5 (Low Critical), B=100 (Surplus), C=20
    const medXCells = within(rows[1]).getAllByRole('button');
    expect(medXCells[0]).toHaveTextContent('5');
    expect(medXCells[0]).toHaveTextContent('Low (Critical)');
    expect(medXCells[1]).toHaveTextContent('100');
    expect(medXCells[1]).toHaveTextContent('Surplus');
    expect(medXCells[2]).toHaveTextContent('20');

    // Medicine Y: A=80 (Surplus), B=10 (Low), C=15
    const medYCells = within(rows[2]).getAllByRole('button');
    expect(medYCells[0]).toHaveTextContent('80');
    expect(medYCells[0]).toHaveTextContent('Surplus');
    expect(medYCells[1]).toHaveTextContent('10');
    expect(medYCells[2]).toHaveTextContent('15');

    // Medicine Z: A=20, B=15 (Low), C=120 (Surplus)
    const medZCells = within(rows[3]).getAllByRole('button');
    expect(medZCells[0]).toHaveTextContent('20');
    expect(medZCells[1]).toHaveTextContent('15');
    expect(medZCells[2]).toHaveTextContent('120');
    expect(medZCells[2]).toHaveTextContent('Surplus');

    expect(await axe(container)).toHaveNoViolations();
  });

  it('opens batch expiry and days-of-cover details when a matrix cell is clicked', async () => {
    const { container } = renderInventory();

    await screen.findByText(/Facility × Medicine Stock Matrix/i);

    const cellBtn = screen.getByRole('button', {
      name: /Medicine X at Facility B/i,
    });
    fireEvent.click(cellBtn);
    expect(cellBtn).toHaveAttribute('aria-pressed', 'true');

    const batchHeading = screen.getByRole('heading', {
      name: /Medicine X — Facility B — District Health Hub/i,
    });
    const batchPanel = batchHeading.closest('section');
    expect(batchPanel).not.toBeNull();
    if (!batchPanel) return;
    expect(within(batchPanel).getByText('BAT-BX-01')).toBeInTheDocument();
    expect(within(batchPanel).getByText('2026-12-22')).toBeInTheDocument();
    expect(within(batchPanel).getByText('BAT-BX-02')).toBeInTheDocument();
    expect(within(batchPanel).getByText('50 days')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();

    // Escape closes drawer and restores focus to the selected matrix cell button
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      screen.queryByRole('heading', {
        name: /Medicine X — Facility B — District Health Hub/i,
      })
    ).not.toBeInTheDocument();
    expect(cellBtn).toHaveFocus();
  });

  it('filters by facility, risk level, and search query cleanly', async () => {
    renderInventory();

    await screen.findByText(/Facility × Medicine Stock Matrix/i);

    fireEvent.change(screen.getByLabelText('Risk level'), {
      target: { value: 'critical' },
    });

    const matrixRegion = screen.getByRole('region', {
      name: 'Facility by Medicine inventory matrix',
    });
    expect(within(matrixRegion).getAllByRole('button')).toHaveLength(1);
    expect(
      within(matrixRegion).getByRole('button', {
        name: /Medicine X at Facility A/i,
      })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(within(matrixRegion).getAllByRole('button')).toHaveLength(9);

    fireEvent.change(screen.getByLabelText('Facility'), {
      target: { value: 'FAC-B' },
    });
    expect(within(matrixRegion).getAllByRole('button')).toHaveLength(3);

    fireEvent.change(screen.getByLabelText('Medicine'), {
      target: { value: 'MED-X' },
    });
    const facBCell = within(matrixRegion).getByRole('button', {
      name: /Medicine X at Facility B/i,
    });
    fireEvent.click(facBCell);
    expect(
      await screen.findByRole('heading', { name: /Medicine X — Facility B/i })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close batch details' }));
    expect(
      screen.queryByRole('heading', { name: /Medicine X — Facility B/i })
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Facility'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Medicine'), { target: { value: 'all' } });

    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: 'BAT-CZ-01' },
    });
    expect(within(matrixRegion).getAllByRole('button')).toHaveLength(1);
    expect(
      within(matrixRegion).getByRole('button', {
        name: /Medicine Z at Facility C/i,
      })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search'), {
      target: { value: 'NO_SUCH_BATCH_999' },
    });
    expect(
      screen.getByText('No inventory matches current filters')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    const restoredMatrix = screen.getByRole('region', {
      name: 'Facility by Medicine inventory matrix',
    });
    expect(within(restoredMatrix).getAllByRole('button')).toHaveLength(9);
  });

  it('uploads CSV via POST /api/upload/inventory and reports validation errors clearly', async () => {
    renderInventory();

    await screen.findByText(/Facility × Medicine Stock Matrix/i);
    const fileInput = screen.getByLabelText('Upload inventory CSV file');

    // Invalid CSV triggers alert
    const invalidCsv = new File(
      ['facility_id,medicine_id\nFAC-A,MED-X'],
      'invalid.csv',
      { type: 'text/csv' }
    );
    fireEvent.change(fileInput, { target: { files: [invalidCsv] } });

    const alertBox = await screen.findByRole('alert');
    expect(alertBox).toHaveTextContent('CSV upload failed');
    expect(alertBox).toHaveTextContent(/missing required column/i);

    // Valid CSV succeeds and refreshes inventory
    const validCsv = new File(
      [
        'facility_id,medicine_id,batch_id,quantity,expiry_date,received_date\n' +
          'FAC-A,MED-X,UP-01,42,2027-06-01,2026-12-01\n',
      ],
      'valid_inventory.csv',
      { type: 'text/csv' }
    );
    fireEvent.change(fileInput, { target: { files: [validCsv] } });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /valid_inventory\.csv uploaded successfully: 1 rows accepted across 1 facilities/i
      );
    });
    expect(
      await screen.findByRole('button', { name: /Medicine X at Facility A.*42/i })
    ).toBeInTheDocument();
  });
});
