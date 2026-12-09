import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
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
import { fetchScenarioCoreBundle } from '../utils/supplyFormatting';

export interface RedistributionBundle {
  redistribution: RedistributionResponse;
  facilities: FacilitiesResponse | null;
  inventory: InventoryResponse | null;
  forecast: ForecastResponse | null;
}

export interface PendingRedistributionAction {
  proposal: RedistributionProposal;
  decision: DecisionAction;
}

export function resolveDecisionDialogCopy(
  pendingAction: PendingRedistributionAction | null
): { title: string; description: string; confirmLabel: string } {
  if (!pendingAction) {
    return { title: '', description: '', confirmLabel: 'Confirm rejection' };
  }
  const { proposal, decision } = pendingAction;
  const route = `from ${proposal.from_facility_name} to ${proposal.to_facility_name}`;
  if (decision === 'approve') {
    return {
      title: `Approve transfer ${proposal.id}`,
      description: `Authorize moving ${proposal.quantity} units of ${proposal.medicine_name} ${route} (${proposal.transit_hours}h transit)? This updates simulated facility stock.`,
      confirmLabel: 'Confirm approval',
    };
  }
  return {
    title: `Reject transfer ${proposal.id}`,
    description: `Reject the proposed transfer of ${proposal.quantity} units of ${proposal.medicine_name} ${route}?`,
    confirmLabel: 'Confirm rejection',
  };
}

async function fetchRedistributionBundle(
  scenario: Parameters<typeof fetchScenarioCoreBundle>[0],
  signal: AbortSignal
): Promise<RedistributionBundle> {
  const redistribution = await apiClient.getRedistribution({ scenario }, { signal });
  const needsFallback = redistribution.proposals.some(
    (p) => !p.constraint_checks || p.constraint_checks.length === 0
  );
  if (!needsFallback) {
    return { redistribution, facilities: null, inventory: null, forecast: null };
  }
  const bundle = await fetchScenarioCoreBundle(scenario, signal);
  return { redistribution, ...bundle };
}

function useTransferDecisionExecutor(
  scenario: Parameters<typeof fetchScenarioCoreBundle>[0],
  userRole: ReturnType<typeof useAppState>['userRole'],
  onSuccess: () => void
) {
  const [pendingAction, setPendingAction] =
    useState<PendingRedistributionAction | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [decisionMessage, setDecisionMessage] = useState('');

  const handleConfirmDecision = async () => {
    if (!pendingAction) return;
    setIsSubmitting(true);
    setDecisionError(null);
    const { proposal, decision } = pendingAction;
    try {
      const note =
        decision === 'approve'
          ? 'Approved by authorised coordinator'
          : 'Rejected during review';
      const res = await apiClient.decideRedistribution(
        proposal.id,
        { decision, decided_by: 'Authorised Supply Officer', note },
        scenario,
        { roleOverride: userRole }
      );
      setDecisionMessage(
        `Transfer proposal ${res.id} (${proposal.quantity} units of ${proposal.medicine_name}, ${proposal.from_facility} to ${proposal.to_facility}) has been ${res.status}.`
      );
      setPendingAction(null);
      onSuccess();
    } catch (err) {
      setDecisionError(
        err instanceof Error ? err.message : 'Failed to record transfer decision.'
      );
      setPendingAction(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    pendingAction,
    setPendingAction,
    isSubmitting,
    decisionError,
    setDecisionError,
    decisionMessage,
    handleConfirmDecision,
  };
}

export function useRedistributionDecisions() {
  const { scenario, userRole } = useAppState();
  const [statusFilter, setStatusFilter] = useState<'all' | ProposalStatus>('all');
  const [refreshNonce, setRefreshNonce] = useState(0);

  const query = useApiQuery<RedistributionBundle>(
    (signal) => fetchRedistributionBundle(scenario, signal),
    [scenario, refreshNonce]
  );

  const visibleProposals = useMemo(() => {
    if (!query.data) return [];
    if (statusFilter === 'all') return query.data.redistribution.proposals;
    return query.data.redistribution.proposals.filter((p) => p.status === statusFilter);
  }, [query.data, statusFilter]);

  const executor = useTransferDecisionExecutor(scenario, userRole, () => {
    setRefreshNonce((n) => n + 1);
  });

  return {
    ...query,
    statusFilter,
    setStatusFilter,
    visibleProposals,
    ...executor,
  };
}

