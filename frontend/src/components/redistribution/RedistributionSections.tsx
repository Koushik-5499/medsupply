import type { RedistributionBundle } from '../../hooks/useRedistributionDecisions';
import type { DecisionAction, RedistributionProposal } from '../../types';
import { EmptyState, Skeleton, StatCard } from '../index';
import { LowRiskIcon, MediumRiskIcon, RedistributionIcon } from '../Icons';
import { evaluateProposalConstraints, ProposalCard } from './ProposalCard';

export function RedistributionStatsGrid({
  data,
  isLoading,
}: Readonly<{
  data: RedistributionBundle | null;
  isLoading: boolean;
}>) {
  const summary = data?.redistribution.summary;
  const loading = isLoading && !data;

  return (
    <section className="stats-grid" aria-label="Redistribution summary">
      <StatCard
        title="Pending Authorised Review"
        value={summary?.pending ?? 0}
        subtitle="Awaiting coordinator decision"
        icon={<MediumRiskIcon />}
        accent="medium"
        loading={loading}
      />
      <StatCard
        title="Approved Transfers"
        value={summary?.approved ?? 0}
        subtitle="Executed in simulation"
        icon={<LowRiskIcon />}
        accent="low"
        loading={loading}
      />
      <StatCard
        title="Total Units Proposed"
        value={summary?.total_units_proposed ?? 0}
        subtitle="Across all candidate routes"
        icon={<RedistributionIcon />}
        accent="brand"
        loading={loading}
      />
      <StatCard
        title="Expiry Units Saved"
        value={summary?.total_expiry_units_saved ?? 0}
        subtitle="Prevented from expiring unused"
        icon={<LowRiskIcon />}
        accent="brand"
        loading={loading}
      />
    </section>
  );
}

export function RedistributionProposalsList({
  data,
  visibleProposals,
  onRequestDecision,
}: Readonly<{
  data: RedistributionBundle | null;
  visibleProposals: RedistributionProposal[];
  onRequestDecision: (proposal: RedistributionProposal, action: DecisionAction) => void;
}>) {
  if (!data) {
    return (
      <div className="panel-card">
        <Skeleton
          lines={5}
          height="2.5rem"
          label="Loading redistribution proposals"
        />
      </div>
    );
  }
  if (visibleProposals.length === 0) {
    return (
      <EmptyState
        title="No transfer proposals in this filter"
        description="Try switching the status filter to view all redistribution proposals."
      />
    );
  }
  return (
    <div className="proposals-grid">
      {visibleProposals.map((proposal) => {
        const constraints =
          proposal.constraint_checks && proposal.constraint_checks.length > 0
            ? proposal.constraint_checks
            : evaluateProposalConstraints(
                proposal,
                data.facilities?.facilities ?? [],
                data.inventory?.items ?? [],
                data.forecast?.forecasts ?? []
              );
        return (
          <ProposalCard
            key={proposal.id}
            proposal={proposal}
            constraints={constraints}
            onRequestDecision={onRequestDecision}
          />
        );
      })}
    </div>
  );
}

