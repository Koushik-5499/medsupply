import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { apiClient, resetMockStore } from '../api';
import { AppStateProvider } from '../context/AppStateContext';
import type { ProcurementResponse, RedistributionResponse } from '../types';

function renderRoute(
  path: string,
  initialScenario: 'challenge' | 'extended' | 'uploaded' = 'challenge'
) {
  return render(
    <AppStateProvider initialTheme="dark" initialScenario={initialScenario}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppStateProvider>
  );
}

const SKIPPED_PROCUREMENT_FIXTURE: ProcurementResponse = {
  scenario: 'challenge',
  as_of_date: '2026-12-07',
  summary: {
    total_recommendations: 0,
    immediate_orders: 0,
    total_recommended_units: 0,
    estimated_total_cost_usd: 0,
    skipped_due_to_transfers: 1,
  },
  recommendations: [],
  skipped_recommendations: [
    {
      facility_id: 'FAC-A',
      facility_name: 'Facility A — Primary Health Clinic',
      medicine_id: 'MED-X',
      medicine_name: 'Medicine X',
      current_stock: 5,
      incoming_transfer_units: 19,
      reorder_point: 22,
      reason:
        'Skipped supplier order: pending incoming transfer of 19 units raises effective stock to 24 units.',
    },
  ],
};

const BACKEND_REDIST_FIXTURE: RedistributionResponse = {
  scenario: 'challenge',
  as_of_date: '2026-12-07',
  summary: {
    total: 1,
    pending: 1,
    approved: 0,
    rejected: 0,
    total_units_proposed: 19,
    total_expiry_units_saved: 14,
  },
  proposals: [
    {
      id: 'REDIST-001',
      from_facility: 'FAC-B',
      from_facility_name: 'Facility B — District Health Hub',
      to_facility: 'FAC-A',
      to_facility_name: 'Facility A — Primary Health Clinic',
      medicine: 'MED-X',
      medicine_name: 'Medicine X',
      batch_id: 'BAT-BX-01',
      quantity: 19,
      distance_km: 45.9,
      transit_hours: 1.5,
      expiry_benefit: 14,
      expiry_benefit_summary: 'Saves 14 units before expiry',
      cold_chain_required: false,
      cold_chain_verified: true,
      status: 'pending',
      priority_score: 120.2,
      reasons: ['Critical 3.9d stockout prevented'],
      constraint_checks: [
        {
          id: 'donor_safety_stock',
          label: 'Donor keeps safety stock',
          detail: 'Backend safety floor: 81 >= 43 units',
          passed: true,
        },
      ],
      created_at: '2026-12-07T08:00:00Z',
      decided_at: null,
      decision_note: null,
    },
  ],
};

async function testSkippedProcurementOrders() {
  vi.spyOn(apiClient, 'getProcurement').mockResolvedValue(SKIPPED_PROCUREMENT_FIXTURE);
  const { container } = renderRoute('/procurement');
  await screen.findByText('Orders Covered by Pending Redistribution Transfers');
  const skipRegion = screen.getByRole('region', {
    name: 'Orders Covered by Pending Redistribution Transfers',
  });
  expect(within(skipRegion).getByText('+19 units')).toBeInTheDocument();
  expect(within(skipRegion).getByText(/raises effective stock to 24 units/i)).toBeInTheDocument();
  expect(await axe(container)).toHaveNoViolations();
}

async function testBackendConstraintChecks() {
  vi.spyOn(apiClient, 'getRedistribution').mockResolvedValue(BACKEND_REDIST_FIXTURE);
  renderRoute('/redistribution');
  expect(
    await screen.findByText(/Backend safety floor: 81 >= 43 units/i)
  ).toBeInTheDocument();
}

async function testUploadedScenarioAndRoleUpdate() {
  const { container } = renderRoute('/settings', 'uploaded');
  await screen.findByRole('heading', { name: 'Settings', level: 1 });
  expect(screen.getByRole('button', { name: 'Uploaded CSV' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Challenge Example' }));
  expect(screen.getByRole('button', { name: 'Uploaded CSV' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Active X-Role header'), {
    target: { value: 'viewer' },
  });
  expect(await screen.findByText('Viewer')).toBeInTheDocument();
  expect(await axe(container)).toHaveNoViolations();
}

describe('Phase 12 Frontend-Backend Alignment', () => {
  beforeEach(() => {
    resetMockStore();
    vi.restoreAllMocks();
  });
  it('displays Orders Covered by Pending Redistribution Transfers on ProcurementPage when backend skips orders', testSkippedProcurementOrders);
  it('prefers backend-computed constraint_checks on RedistributionPage cards', testBackendConstraintChecks);
  it('persists Uploaded CSV option across scenario switching and updates role in Settings', testUploadedScenarioAndRoleUpdate);
});
