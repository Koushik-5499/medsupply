import { ConfirmDialog, ErrorState } from '../components';
import {
  RedistributionProposalsList,
  RedistributionStatsGrid,
} from '../components/redistribution/RedistributionSections';
import {
  resolveDecisionDialogCopy,
  useRedistributionDecisions,
} from '../hooks/useRedistributionDecisions';
import type { ProposalStatus } from '../types';

function RedistributionHeader({
  statusFilter,
  onStatusChange,
}: Readonly<{
  statusFilter: 'all' | ProposalStatus;
  onStatusChange: (next: 'all' | ProposalStatus) => void;
}>) {
  return (
    <div className="page-header">
      <div>
        <h1 className="page-title">Smart Resource Redistribution</h1>
        <p className="page-subtitle">
          Inter-facility transfer proposals balancing shortage urgency, expiry rescue,
          transport limits, and cold-chain compatibility.
        </p>
      </div>
      <div className="field-group">
        <label htmlFor="redistribution-status-filter" className="field-label">
          Proposal status
        </label>
        <select
          id="redistribution-status-filter"
          className="field-control"
          value={statusFilter}
          onChange={(e) => {
            onStatusChange(e.target.value as 'all' | ProposalStatus);
          }}
        >
          <option value="all">All proposals</option>
          <option value="pending">Pending authorised review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>
    </div>
  );
}

function RedistributionBody({
  red,
}: Readonly<{ red: ReturnType<typeof useRedistributionDecisions> }>) {
  const dialogCopy = resolveDecisionDialogCopy(red.pendingAction);
  return (
    <>
      {red.decisionMessage ? (
        <div className="upload-banner" role="status">
          {red.decisionMessage}
        </div>
      ) : null}
      {red.decisionError ? (
        <ErrorState
          title="Decision could not be recorded"
          message={red.decisionError}
          onRetry={() => {
            red.setDecisionError(null);
          }}
          retryLabel="Dismiss"
        />
      ) : null}
      <RedistributionStatsGrid data={red.data} isLoading={red.isLoading} />
      <RedistributionProposalsList
        data={red.data}
        visibleProposals={red.visibleProposals}
        onRequestDecision={(proposal, decision) => {
          red.setPendingAction({ proposal, decision });
        }}
      />
      <ConfirmDialog
        isOpen={Boolean(red.pendingAction)}
        title={dialogCopy.title}
        description={dialogCopy.description}
        confirmLabel={dialogCopy.confirmLabel}
        variant={red.pendingAction?.decision === 'reject' ? 'danger' : 'primary'}
        isSubmitting={red.isSubmitting}
        onConfirm={() => {
          void red.handleConfirmDecision();
        }}
        onCancel={() => {
          red.setPendingAction(null);
        }}
      />
    </>
  );
}

export function RedistributionPage() {
  const red = useRedistributionDecisions();

  if (red.error) {
    return (
      <div className="page-stack">
        <div className="sr-only" aria-live="polite">
          {red.error.message}
        </div>
        <h1 className="page-title">Smart Resource Redistribution</h1>
        <ErrorState
          title="Unable to load redistribution proposals"
          message={red.error.message}
          onRetry={red.retry}
        />
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="sr-only" aria-live="polite">
        {red.decisionMessage}
      </div>
      <RedistributionHeader
        statusFilter={red.statusFilter}
        onStatusChange={red.setStatusFilter}
      />
      <RedistributionBody red={red} />
    </div>
  );
}
