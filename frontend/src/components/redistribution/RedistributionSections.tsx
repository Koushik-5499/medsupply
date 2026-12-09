import type { RedistributionBundle } from '../../hooks/useRedistributionDecisions';
import type {
  ConstraintCheck,
  DecisionAction,
  RedistributionProposal,
  RedistributionSummary,
} from '../../types';
import { EmptyState, Skeleton, StatCard } from '../index';
import { LowRiskIcon, MediumRiskIcon, RedistributionIcon } from '../Icons';
import { evaluateProposalConstraints, ProposalCard } from './ProposalCard';

function buildRedistributionCards(
  summary: RedistributionSummary | undefined,
  loading: boolean
) {
  const pending = summary ? summary.pending : 0;
  const approved = summary ? summary.approved : 0;
  const totalProposed = summary ? summary.total_units_proposed : 0;
  const totalSaved = summary ? summary.total_expiry_units_saved : 0;
  return [
    {
      title: 'Pending Authorised Review',
      value: pending,
      subtitle: 'Awaiting coordinator decision',
      icon: <MediumRiskIcon />,
      accent: 'medium' as const,
      loading,
    },
    {
      title: 'Approved Transfers',
      value: approved,
      subtitle: 'Executed in simulation',
      icon: <LowRiskIcon />,
      accent: 'low' as const,
      loading,
    },
    {
      title: 'Total Units Proposed',
      value: totalProposed,
      subtitle: 'Across all candidate routes',
      icon: <RedistributionIcon />,
      accent: 'brand' as const,
      loading,
    },
    {
      title: 'Expiry Units Saved',
      value: totalSaved,
      subtitle: 'Prevented from expiring unused',
      icon: <LowRiskIcon />,
      accent: 'brand' as const,
      loading,
    },
  ];
}

export function RedistributionStatsGrid({
  data,
  isLoading,
}: Readonly<{
  data: RedistributionBundle | null;
  isLoading: boolean;
}>) {
  const cards = buildRedistributionCards(data?.redistribution.summary, isLoading && !data);
  return (
    <section className="stats-grid" aria-label="Redistribution summary">
      {cards.map((card) => (
        <StatCard key={card.title} {...card} />
      ))}
    </section>
  );
}

function resolveProposalConstraints(
  proposal: RedistributionProposal,
  data: RedistributionBundle
): ConstraintCheck[] {
  const existing = proposal.constraint_checks;
  if (existing && existing.length > 0) {
    return existing;
  }
  return evaluateProposalConstraints(
    proposal,
    data.facilities ? data.facilities.facilities : [],
    data.inventory ? data.inventory.items : [],
    data.forecast ? data.forecast.forecasts : []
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
      {visibleProposals.map((proposal) => (
        <ProposalCard
          key={proposal.id}
          proposal={proposal}
          constraints={resolveProposalConstraints(proposal, data)}
          onRequestDecision={onRequestDecision}
        />
      ))}
    </div>
  );
}
