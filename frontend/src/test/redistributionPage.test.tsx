import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import { resetMockStore } from '../api';
import { AppStateProvider } from '../context/AppStateContext';

function renderRedistribution() {
  return render(
    <AppStateProvider initialTheme="dark" initialScenario="challenge">
      <MemoryRouter initialEntries={['/redistribution']}>
        <AppRoutes />
      </MemoryRouter>
    </AppStateProvider>
  );
}

async function testProposalCardsAndConstraints() {
  const { container } = renderRedistribution();
  await screen.findByText(
    /Facility B — District Health Hub → Facility A — Primary Health Clinic/i
  );
  expect(screen.getAllByRole('article').length).toBeGreaterThanOrEqual(7);
  expect(container.querySelectorAll('.proposal-status-pill--pending')).toHaveLength(3);

  const firstCard = screen
    .getByRole('heading', {
      name: /Facility B — District Health Hub → Facility A — Primary Health Clinic/i,
    })
    .closest('article');
  expect(firstCard).not.toBeNull();
  if (!firstCard) return;

  expect(within(firstCard).getByText('15 units')).toBeInTheDocument();
  expect(within(firstCard).getByText('1.5h (45.9 km)')).toBeInTheDocument();
  expect(within(firstCard).getByText('15 units saved')).toBeInTheDocument();
  for (const label of [
    'Donor keeps safety stock',
    'Arrives before stockout',
    'Within transport capacity',
    'Expiry still valid on arrival',
    'Cold-chain match',
  ]) {
    expect(within(firstCard).getByText(label)).toBeInTheDocument();
  }
  expect(await axe(container)).toHaveNoViolations();
}

function confirmProposalDecision(
  headingPattern: RegExp,
  actionName: 'Approve' | 'Reject',
  dialogPattern: RegExp,
  confirmName: string
) {
  const card = screen.getByRole('heading', { name: headingPattern }).closest('article');
  expect(card).not.toBeNull();
  if (!card) return null;
  fireEvent.click(within(card).getByRole('button', { name: actionName }));
  const dialog = screen.getByRole('dialog', { name: dialogPattern });
  expect(dialog).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: confirmName }));
  return card;
}

async function testApproveAndRejectFlow() {
  const { container } = renderRedistribution();
  await screen.findByText(
    /Facility B — District Health Hub → Facility A — Primary Health Clinic/i
  );

  const firstCard = confirmProposalDecision(
    /Facility B — District Health Hub → Facility A — Primary Health Clinic/i,
    'Approve',
    /Approve transfer RED-CHAL-001/i,
    'Confirm approval'
  );
  await waitFor(() => {
    expect(screen.getByRole('status')).toHaveTextContent(/Transfer proposal RED-CHAL-001.*approved/i);
  });
  if (firstCard) expect(await within(firstCard).findByText('Approved')).toBeInTheDocument();

  const secondCard = confirmProposalDecision(
    /Facility C — Sub-District Clinic → Facility B — District Health Hub/i,
    'Reject',
    /Reject transfer RED-CHAL-003/i,
    'Confirm rejection'
  );
  await waitFor(() => {
    expect(screen.getByRole('status')).toHaveTextContent(/Transfer proposal RED-CHAL-003.*rejected/i);
  });
  if (secondCard) expect(await within(secondCard).findByText('Rejected')).toBeInTheDocument();
  expect(await axe(container)).toHaveNoViolations();
}

describe('RedistributionPage', () => {
  beforeEach(() => {
    resetMockStore();
  });
  it(
    'displays proposal cards, Pending authorised review labels, and 5 constraint checks',
    testProposalCardsAndConstraints
  );
  it(
    'approves and rejects proposals via ConfirmDialog and announces decision in aria-live',
    testApproveAndRejectFlow
  );
});
