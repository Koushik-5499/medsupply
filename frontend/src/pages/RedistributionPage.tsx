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

export function RedistributionPage() {
  const {
    data,
    isLoading,
    error,
    retry,
    statusFilter,
    setStatusFilter,
    visibleProposals,
    pendingAction,
    setPendingAction,
    isSubmitting,
    decisionError,
    setDecisionError,
    decisionMessage,
    handleConfirmDecision,
  } = useRedistributionDecisions();

  if (error) {
    return (
      <div className="page-stack">
        <div className="sr-only" aria-live="polite">
          {error.message}
        </div>
        <h1 className="page-title">Smart Resource Redistribution</h1>
        <ErrorState
          title="Unable to load redistribution proposals"
          message={error.message}
          onRetry={retry}
        />
      </div>
    );
  }

  const dialogCopy = resolveDecisionDialogCopy(pendingAction);

  return (
    <div className="page-stack">
      <div className="sr-only" aria-live="polite">
        {decisionMessage}
      </div>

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
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ProposalStatus)}
          >
            <option value="all">All proposals</option>
            <option value="pending">Pending authorised review</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
      </div>

      {decisionMessage ? (
        <div className="upload-banner" role="status">
          {decisionMessage}
        </div>
      ) : null}

      {decisionError ? (
        <ErrorState
          title="Decision could not be recorded"
          message={decisionError}
          onRetry={() => setDecisionError(null)}
          retryLabel="Dismiss"
        />
      ) : null}

      <RedistributionStatsGrid data={data} isLoading={isLoading} />
      <RedistributionProposalsList
        data={data}
        visibleProposals={visibleProposals}
        onRequestDecision={(proposal, decision) =>
          setPendingAction({ proposal, decision })
        }
      />

      <ConfirmDialog
        isOpen={Boolean(pendingAction)}
        title={dialogCopy.title}
        description={dialogCopy.description}
        confirmLabel={dialogCopy.confirmLabel}
        variant={pendingAction?.decision === 'reject' ? 'danger' : 'primary'}
        isSubmitting={isSubmitting}
        onConfirm={() => {
          void handleConfirmDecision();
        }}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}
