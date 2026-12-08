import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  PageErrorView,
  RiskBadge,
  Skeleton,
  StatCard,
  type DataTableColumn,
} from '../components';
import type { RiskLevel } from '../types';

interface SampleRow {
  id: string;
  facility: string;
  daysLeft: number;
  risk: RiskLevel;
}

const SAMPLE_ROWS: SampleRow[] = [
  { id: '1', facility: 'Facility B', daysLeft: 10, risk: 'high' },
  { id: '2', facility: 'Facility A', daysLeft: 4, risk: 'critical' },
  { id: '3', facility: 'Facility C', daysLeft: 20, risk: 'medium' },
];

const COLUMNS: DataTableColumn<SampleRow>[] = [
  {
    key: 'facility',
    header: 'Facility',
    sortable: true,
    isRowHeader: true,
    sortValue: (row) => row.facility,
    render: (row) => row.facility,
  },
  {
    key: 'daysLeft',
    header: 'Days Left',
    sortable: true,
    align: 'right',
    sortValue: (row) => row.daysLeft,
    render: (row) => `${row.daysLeft}d`,
  },
  {
    key: 'risk',
    header: 'Risk',
    render: (row) => <RiskBadge level={row.risk} />,
  },
];

describe('Reusable UI Components', () => {
  it('RiskBadge renders icon + text label for every risk level without axe violations', async () => {
    const { container } = render(
      <div>
        <RiskBadge level="critical" />
        <RiskBadge level="high" />
        <RiskBadge level="medium" />
        <RiskBadge level="low" />
      </div>
    );

    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.getByText('Medium')).toBeInTheDocument();
    expect(screen.getByText('Low')).toBeInTheDocument();
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(4);

    expect(await axe(container)).toHaveNoViolations();
  });

  it('StatCard renders metrics and accessible loading skeletons', async () => {
    const { container, rerender } = render(
      <StatCard
        title="Critical Shortages"
        value={5}
        subtitle="Within 7 days"
        delta="+2 this week"
        accent="critical"
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Critical Shortages' })
    ).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    rerender(<StatCard title="Critical Shortages" value={0} loading />);
    expect(
      screen.getByRole('status', { name: 'Loading Critical Shortages' })
    ).toHaveAttribute('aria-busy', 'true');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('DataTable renders caption, th scope, sorting, and empty state cleanly', async () => {
    const { container, rerender } = render(
      <DataTable
        caption="Stockout Risk Overview"
        captionSubtitle="Sortable facility summary"
        columns={COLUMNS}
        rows={SAMPLE_ROWS}
        getRowKey={(r) => r.id}
      />
    );

    expect(screen.getByText('Stockout Risk Overview')).toBeInTheDocument();
    const colHeaders = screen.getAllByRole('columnheader');
    expect(colHeaders[0]).toHaveAttribute('scope', 'col');
    expect(colHeaders[0]).toHaveAttribute('aria-sort', 'none');

    const rowHeaders = screen.getAllByRole('rowheader');
    expect(rowHeaders).toHaveLength(3);
    expect(rowHeaders[0]).toHaveAttribute('scope', 'row');

    const sortBtn = screen.getByRole('button', { name: 'Days Left' });
    fireEvent.click(sortBtn);
    expect(colHeaders[1]).toHaveAttribute('aria-sort', 'ascending');

    const bodyRows = screen.getAllByRole('row').slice(1);
    expect(within(bodyRows[0]).getByText('Facility A')).toBeInTheDocument();

    fireEvent.click(sortBtn);
    expect(colHeaders[1]).toHaveAttribute('aria-sort', 'descending');
    const descRows = screen.getAllByRole('row').slice(1);
    expect(within(descRows[0]).getByText('Facility C')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();

    rerender(
      <DataTable
        caption="Stockout Risk Overview"
        columns={COLUMNS}
        rows={[]}
        getRowKey={(r) => r.id}
        emptyTitle="No risks found"
        emptyDescription="All facilities are above safety buffer."
      />
    );
    expect(screen.getByText('No risks found')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('EmptyState, ErrorState, and Skeleton satisfy accessibility checks', async () => {
    const onRetry = vi.fn();
    const { container } = render(
      <div>
        <EmptyState title="Nothing here" description="No records yet." />
        <ErrorState message="Network timeout" onRetry={onRetry} />
        <Skeleton lines={2} label="Loading table rows" />
      </div>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('ConfirmDialog traps focus, closes on Escape, and restores trigger focus', async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const [confirmed, setConfirmed] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open confirm
          </button>
          {confirmed ? <p>Confirmed!</p> : null}
          <ConfirmDialog
            isOpen={open}
            title="Approve transfer"
            description="Send 15 units from Facility B to Facility A?"
            confirmLabel="Approve"
            onConfirm={() => {
              setConfirmed(true);
              setOpen(false);
            }}
            onCancel={() => setOpen(false)}
          />
        </div>
      );
    }

    const { container } = render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open confirm' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Approve transfer' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    const closeBtn = screen.getByRole('button', { name: 'Close dialog' });
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    const approveBtn = screen.getByRole('button', { name: 'Approve' });

    expect(cancelBtn).toHaveFocus();

    // Forward Tab from last focusable element wraps to first
    approveBtn.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();

    // Reverse Shift+Tab from first focusable element wraps to last
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(approveBtn).toHaveFocus();

    expect(await axe(container)).toHaveNoViolations();

    // Escape dismisses dialog and restores trigger focus
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('PageErrorView renders heading, live alert text, retry action, and passes axe checks', async () => {
    const onRetry = vi.fn();
    const { container } = render(
      <PageErrorView
        pageTitle="Inventory Explorer"
        errorTitle="Unable to load inventory"
        message="Network timeout"
        onRetry={onRetry}
        liveText="Error loading inventory"
      />
    );

    expect(
      screen.getByRole('heading', { name: 'Inventory Explorer', level: 1 })
    ).toBeInTheDocument();
    expect(screen.getByText('Network timeout')).toBeInTheDocument();
    expect(screen.getByText('Error loading inventory')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();
  });
});
