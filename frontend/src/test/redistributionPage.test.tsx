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

describe('RedistributionPage', () => {
  beforeEach(() => {
    resetMockStore();
  });

  it('displays proposal cards, Pending authorised review labels, and 5 constraint checks', async () => {
    const { container } = renderRedistribution();

    await screen.findByText(
      /Facility B — District Health Hub → Facility A — Primary Health Clinic/i
    );

    const proposalCards = screen.getAllByRole('article');
    // 4 StatCards + 3 ProposalCards = 7 articles; check 3 proposal status pills
    expect(proposalCards.length).toBeGreaterThanOrEqual(7);
    expect(container.querySelectorAll('.proposal-status-pill--pending')).toHaveLength(
      3
    );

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

    // All 5 checklist items
    expect(within(firstCard).getByText('Donor keeps safety stock')).toBeInTheDocument();
    expect(within(firstCard).getByText('Arrives before stockout')).toBeInTheDocument();
    expect(
      within(firstCard).getByText('Within transport capacity')
    ).toBeInTheDocument();
    expect(
      within(firstCard).getByText('Expiry still valid on arrival')
    ).toBeInTheDocument();
    expect(within(firstCard).getByText('Cold-chain match')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it('approves and rejects proposals via ConfirmDialog and announces decision in aria-live', async () => {
    const { container } = renderRedistribution();

    await screen.findByText(
      /Facility B — District Health Hub → Facility A — Primary Health Clinic/i
    );

    const firstCard = screen
      .getByRole('heading', {
        name: /Facility B — District Health Hub → Facility A — Primary Health Clinic/i,
      })
      .closest('article');
    expect(firstCard).not.toBeNull();
    if (!firstCard) return;

    // Approve first proposal via ConfirmDialog
    fireEvent.click(within(firstCard).getByRole('button', { name: 'Approve' }));
    const approveDialog = screen.getByRole('dialog', {
      name: /Approve transfer RED-CHAL-001/i,
    });
    expect(approveDialog).toBeInTheDocument();

    fireEvent.click(
      within(approveDialog).getByRole('button', { name: 'Confirm approval' })
    );

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /Transfer proposal RED-CHAL-001.*approved/i
      );
    });
    expect(await within(firstCard).findByText('Approved')).toBeInTheDocument();

    // Reject second proposal via ConfirmDialog
    const secondCard = screen
      .getByRole('heading', {
        name: /Facility C — Sub-District Clinic → Facility B — District Health Hub/i,
      })
      .closest('article');
    expect(secondCard).not.toBeNull();
    if (!secondCard) return;

    fireEvent.click(within(secondCard).getByRole('button', { name: 'Reject' }));
    const rejectDialog = screen.getByRole('dialog', {
      name: /Reject transfer RED-CHAL-003/i,
    });
    fireEvent.click(
      within(rejectDialog).getByRole('button', { name: 'Confirm rejection' })
    );

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /Transfer proposal RED-CHAL-003.*rejected/i
      );
    });
    expect(await within(secondCard).findByText('Rejected')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });
});
