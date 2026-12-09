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

function assertRowButtons(row: HTMLElement, texts: string[]) {
  const btns = within(row).getAllByRole('button');
  texts.forEach((txt, idx) => {
    expect(btns[idx]).toHaveTextContent(txt);
  });
}

async function testChallengeMatrixLayout() {
  const { container } = renderInventory();
  await screen.findByText(/Facility × Medicine Stock Matrix/i);
  const matrixRegion = screen.getByRole('region', {
    name: 'Facility by Medicine inventory matrix',
  });
  const rows = within(matrixRegion).getAllByRole('row');
  expect(rows).toHaveLength(4);
  assertRowButtons(rows[1], ['5', '100', '20']);
  assertRowButtons(rows[1], ['Low (Critical)', 'Surplus', '20']);
  assertRowButtons(rows[2], ['80', '10', '15']);
  assertRowButtons(rows[2], ['Surplus', 'Low', '15']);
  assertRowButtons(rows[3], ['20', '15', '120']);
  assertRowButtons(rows[3], ['20', 'Low', 'Surplus']);
  expect(await axe(container)).toHaveNoViolations();
}

async function testBatchDrawerDetails() {
  const { container } = renderInventory();
  await screen.findByText(/Facility × Medicine Stock Matrix/i);
  const cellBtn = screen.getByRole('button', { name: /Medicine X at Facility B/i });
  fireEvent.click(cellBtn);
  expect(cellBtn).toHaveAttribute('aria-pressed', 'true');
  const batchPanel = screen
    .getByRole('heading', { name: /Medicine X — Facility B — District Health Hub/i })
    .closest('section');
  expect(batchPanel).not.toBeNull();
  if (!batchPanel) return;
  expect(within(batchPanel).getByText('BAT-BX-01')).toBeInTheDocument();
  expect(within(batchPanel).getByText('2026-12-22')).toBeInTheDocument();
  expect(within(batchPanel).getByText('BAT-BX-02')).toBeInTheDocument();
  expect(within(batchPanel).getByText('50 days')).toBeInTheDocument();
  expect(await axe(container)).toHaveNoViolations();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('heading', { name: /Medicine X — Facility B — District Health Hub/i })).not.toBeInTheDocument();
  expect(cellBtn).toHaveFocus();
}

function assertRiskAndFacilityFilters(matrixRegion: HTMLElement) {
  fireEvent.change(screen.getByLabelText('Risk level'), { target: { value: 'critical' } });
  expect(within(matrixRegion).getAllByRole('button')).toHaveLength(1);
  expect(within(matrixRegion).getByRole('button', { name: /Medicine X at Facility A/i })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(within(matrixRegion).getAllByRole('button')).toHaveLength(9);
  fireEvent.change(screen.getByLabelText('Facility'), { target: { value: 'FAC-B' } });
  expect(within(matrixRegion).getAllByRole('button')).toHaveLength(3);
  fireEvent.change(screen.getByLabelText('Medicine'), { target: { value: 'MED-X' } });
  fireEvent.click(within(matrixRegion).getByRole('button', { name: /Medicine X at Facility B/i }));
}

async function testFiltersAndSearchReset() {
  renderInventory();
  await screen.findByText(/Facility × Medicine Stock Matrix/i);
  const matrixRegion = screen.getByRole('region', {
    name: 'Facility by Medicine inventory matrix',
  });
  assertRiskAndFacilityFilters(matrixRegion);
  expect(await screen.findByRole('heading', { name: /Medicine X — Facility B/i })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close batch details' }));
  expect(screen.queryByRole('heading', { name: /Medicine X — Facility B/i })).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Facility'), { target: { value: 'all' } });
  fireEvent.change(screen.getByLabelText('Medicine'), { target: { value: 'all' } });
  fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'BAT-CZ-01' } });
  expect(within(matrixRegion).getAllByRole('button')).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'NO_SUCH_BATCH_999' } });
  expect(screen.getByText('No inventory matches current filters')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
  expect(within(screen.getByRole('region', { name: 'Facility by Medicine inventory matrix' })).getAllByRole('button')).toHaveLength(9);
}

async function testCsvUploadValidation() {
  renderInventory();
  await screen.findByText(/Facility × Medicine Stock Matrix/i);
  const fileInput = screen.getByLabelText('Upload inventory CSV file');
  fireEvent.change(fileInput, {
    target: { files: [new File(['facility_id,medicine_id\nFAC-A,MED-X'], 'invalid.csv', { type: 'text/csv' })] },
  });
  const alertBox = await screen.findByRole('alert');
  expect(alertBox).toHaveTextContent('CSV upload failed');
  expect(alertBox).toHaveTextContent(/missing required column/i);

  const csvBody =
    'facility_id,medicine_id,batch_id,quantity,expiry_date,received_date\nFAC-A,MED-X,UP-01,42,2027-06-01,2026-12-01\n';
  fireEvent.change(fileInput, {
    target: { files: [new File([csvBody], 'valid_inventory.csv', { type: 'text/csv' })] },
  });
  await waitFor(() => {
    expect(screen.getByRole('status')).toHaveTextContent(/valid_inventory\.csv uploaded successfully: 1 rows accepted across 1 facilities/i);
  });
  expect(await screen.findByRole('button', { name: /Medicine X at Facility A.*42/i })).toBeInTheDocument();
}

describe('InventoryPage', () => {
  beforeEach(() => {
    resetMockStore();
  });
  it('reproduces the Challenge Example Facility x Medicine matrix with low/surplus indicators', testChallengeMatrixLayout);
  it('opens batch expiry and days-of-cover details when a matrix cell is clicked', testBatchDrawerDetails);
  it('filters by facility, risk level, and search query cleanly', testFiltersAndSearchReset);
  it('uploads CSV via POST /api/upload/inventory and reports validation errors clearly', testCsvUploadValidation);
});
