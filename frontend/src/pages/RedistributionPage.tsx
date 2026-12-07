import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Skeleton,
  StatCard,
} from '../components';
import { LowRiskIcon, MediumRiskIcon, RedistributionIcon } from '../components/Icons';
import {
  ProposalCard,
  evaluateProposalConstraints,
} from '../components/redistribution/ProposalCard';
import { useAppState } from '../context/AppStateContext';
import type {
  DecisionAction,
  FacilitiesResponse,
  ForecastResponse,
  InventoryResponse,
  ProposalStatus,
  RedistributionProposal,
  RedistributionResponse,
} from '../types';

interface RedistributionBundle {
  redistribution: RedistributionResponse;
  facilities: FacilitiesResponse | null;
  inventory: InventoryResponse | null;
  forecast: ForecastResponse | null;
}

export function RedistributionPage() {
  const { scenario, userRole } = useAppState();
  const [statusFilter, setStatusFilter] = useState<'all' | ProposalStatus>('all');
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [pendingAction, setPendingAction] = useState<{
    proposal: RedistributionProposal;
    decision: DecisionAction;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [decisionMessage, setDecisionMessage] = useState<string>('');

  const { data, isLoading, error, retry } = useApiQuery<RedistributionBundle>(
    async (signal) => {
      const redistribution = await apiClient.getRedistribution(
        { scenario },
        { signal }
      );
      const needsFallbackConstraints = redistribution.proposals.some(
        (p) => !p.constraint_checks || p.constraint_checks.length === 0
      );
      if (!needsFallbackConstraints) {
        return {
          redistribution,
          facilities: null,
          inventory: null,
          forecast: null,
        };
      }
      const [facilities, inventory, forecast] = await Promise.all([
        apiClient.getFacilities(scenario, { signal }),
        apiClient.getInventory({ scenario }, { signal }),
        apiClient.getForecast({ scenario }, { signal }),
      ]);
      return { redistribution, facilities, inventory, forecast };
    },
    [scenario, refreshNonce]
  );

  const visibleProposals = useMemo(() => {
    if (!data) return [];
    if (statusFilter === 'all') return data.redistribution.proposals;
    return data.redistribution.proposals.filter((p) => p.status === statusFilter);
  }, [data, statusFilter]);

  const handleConfirmDecision = async () => {
    if (!pendingAction) return;
    setIsSubmitting(true);
    setDecisionError(null);

    const { proposal, decision } = pendingAction;
    try {
      const res = await apiClient.decideRedistribution(
        proposal.id,
        {
          decision,
          decided_by: 'Authorised Supply Officer',
          note:
            decision === 'approve'
              ? 'Approved by authorised coordinator'
              : 'Rejected during review',
        },
        scenario,
        { roleOverride: userRole }
      );
      setDecisionMessage(
        `Transfer proposal ${res.id} (${proposal.quantity} units of ${proposal.medicine_name}, ${proposal.from_facility} to ${proposal.to_facility}) has been ${res.status}.`
      );
      setPendingAction(null);
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      setDecisionError(
        err instanceof Error ? err.message : 'Failed to record transfer decision.'
      );
      setPendingAction(null);
    } finally {
      setIsSubmitting(false);
    }
  };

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

      <section className="stats-grid" aria-label="Redistribution summary">
        <StatCard
          title="Pending Authorised Review"
          value={data?.redistribution.summary.pending ?? 0}
          subtitle="Awaiting coordinator decision"
          icon={<MediumRiskIcon />}
          accent="medium"
          loading={isLoading && !data}
        />
        <StatCard
          title="Approved Transfers"
          value={data?.redistribution.summary.approved ?? 0}
          subtitle="Authorized for dispatch"
          icon={<LowRiskIcon />}
          accent="low"
          loading={isLoading && !data}
        />
        <StatCard
          title="Units Proposed"
          value={data?.redistribution.summary.total_units_proposed ?? 0}
          subtitle="Across active proposals"
          icon={<RedistributionIcon />}
          accent="brand"
          loading={isLoading && !data}
        />
        <StatCard
          title="Expiry Units Saved"
          value={data?.redistribution.summary.total_expiry_units_saved ?? 0}
          subtitle="Prevented from expiring unused"
          icon={<LowRiskIcon />}
          accent="brand"
          loading={isLoading && !data}
        />
      </section>

      {!data ? (
        <div className="panel-card">
          <Skeleton
            lines={5}
            height="2.5rem"
            label="Loading redistribution proposals"
          />
        </div>
      ) : visibleProposals.length === 0 ? (
        <EmptyState
          title="No transfer proposals in this filter"
          description="Try switching the status filter to view all redistribution proposals."
        />
      ) : (
        <div className="proposals-grid">
          {visibleProposals.map((proposal) => (
            <ProposalCard
              key={proposal.id}
              proposal={proposal}
              constraints={
                proposal.constraint_checks && proposal.constraint_checks.length > 0
                  ? proposal.constraint_checks
                  : evaluateProposalConstraints(
                      proposal,
                      data.facilities?.facilities ?? [],
                      data.inventory?.items ?? [],
                      data.forecast?.forecasts ?? []
                    )
              }
              onRequestDecision={(prop, decision) =>
                setPendingAction({ proposal: prop, decision })
              }
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(pendingAction)}
        title={
          pendingAction
            ? `${pendingAction.decision === 'approve' ? 'Approve' : 'Reject'} transfer ${pendingAction.proposal.id}`
            : ''
        }
        description={
          pendingAction
            ? pendingAction.decision === 'approve'
              ? `Authorize moving ${pendingAction.proposal.quantity} units of ${pendingAction.proposal.medicine_name} from ${pendingAction.proposal.from_facility_name} to ${pendingAction.proposal.to_facility_name} (${pendingAction.proposal.transit_hours}h transit)? This updates simulated facility stock.`
              : `Reject the proposed transfer of ${pendingAction.proposal.quantity} units of ${pendingAction.proposal.medicine_name} from ${pendingAction.proposal.from_facility_name} to ${pendingAction.proposal.to_facility_name}?`
            : ''
        }
        confirmLabel={
          pendingAction?.decision === 'approve'
            ? 'Confirm approval'
            : 'Confirm rejection'
        }
        variant={pendingAction?.decision === 'reject' ? 'danger' : 'primary'}
        isSubmitting={isSubmitting}
        onConfirm={handleConfirmDecision}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}
