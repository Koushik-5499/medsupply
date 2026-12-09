import type { DecisionAction, RedistributionProposal } from '../../types';
import { CriticalRiskIcon, LowRiskIcon, MediumRiskIcon } from '../Icons';
import {
  evaluateProposalConstraints,
  type ConstraintCheck,
} from './proposalConstraints';

export { evaluateProposalConstraints, type ConstraintCheck };

export interface ProposalCardProps {
  proposal: RedistributionProposal;
  constraints: ConstraintCheck[];
  onRequestDecision: (proposal: RedistributionProposal, action: DecisionAction) => void;
}

const PROPOSAL_STATUS_LABELS: Record<RedistributionProposal['status'], string> = {
  pending: 'Pending authorised review',
  approved: 'Approved',
  rejected: 'Rejected',
};

function renderStatusIcon(status: RedistributionProposal['status']) {
  if (status === 'pending') return <MediumRiskIcon />;
  if (status === 'approved') return <LowRiskIcon />;
  return <CriticalRiskIcon />;
}

function ProposalCardHeader({
  proposal,
}: Readonly<{ proposal: RedistributionProposal }>) {
  return (
    <div className="proposal-card-header">
      <div>
        <span className="mono-code">{proposal.id}</span>
        <h2 id={`proposal-title-${proposal.id}`} className="proposal-route">
          {proposal.from_facility_name} → {proposal.to_facility_name}
        </h2>
        <p className="panel-description">
          <strong>{proposal.medicine_name}</strong> · Batch{' '}
          <span className="mono-code">{proposal.batch_id}</span>
        </p>
      </div>
      <span className={`proposal-status-pill proposal-status-pill--${proposal.status}`}>
        {renderStatusIcon(proposal.status)}
        <span>{PROPOSAL_STATUS_LABELS[proposal.status]}</span>
      </span>
    </div>
  );
}

function ProposalMetricsGrid({
  proposal,
}: Readonly<{ proposal: RedistributionProposal }>) {
  const benefitLabel =
    proposal.expiry_benefit > 0 ? `${proposal.expiry_benefit} units saved` : 'Rebalance';
  return (
    <div className="proposal-metrics">
      <div>
        <span className="proposal-metric-label">Quantity</span>
        <span className="proposal-metric-value">{proposal.quantity} units</span>
      </div>
      <div>
        <span className="proposal-metric-label">Transit Time</span>
        <span className="proposal-metric-value">
          {proposal.transit_hours}h ({proposal.distance_km} km)
        </span>
      </div>
      <div>
        <span className="proposal-metric-label">Expiry Benefit</span>
        <span className="proposal-metric-value">{benefitLabel}</span>
      </div>
      <div>
        <span className="proposal-metric-label">Priority Score</span>
        <span className="proposal-metric-value">{proposal.priority_score}</span>
      </div>
    </div>
  );
}

function ProposalConstraintsList({
  constraints,
}: Readonly<{ constraints: ConstraintCheck[] }>) {
  return (
    <div>
      <h3 className="field-label" style={{ marginBottom: '0.35rem' }}>
        Constraint checks
      </h3>
      <ul className="constraint-checklist">
        {constraints.map((check) => (
          <li
            key={check.id}
            className={`constraint-item ${check.passed ? 'constraint-item--pass' : 'constraint-item--fail'}`}
          >
            {check.passed ? <LowRiskIcon /> : <CriticalRiskIcon />}
            <span>
              <strong>{check.label}</strong> — {check.detail}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProposalActionsFooter({
  proposal,
  onRequestDecision,
}: Readonly<{
  proposal: RedistributionProposal;
  onRequestDecision: (p: RedistributionProposal, action: DecisionAction) => void;
}>) {
  if (proposal.status !== 'pending') {
    const atSuffix = proposal.decided_at ? ` at ${proposal.decided_at}` : '';
    const noteSuffix = proposal.decision_note ? ` — "${proposal.decision_note}"` : '';
    return (
      <div className="proposal-actions">
        <span className="matrix-med-sub">
          Decision recorded{atSuffix}
          {noteSuffix}
        </span>
      </div>
    );
  }
  return (
    <div className="proposal-actions">
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => {
          onRequestDecision(proposal, 'reject');
        }}
      >
        Reject
      </button>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => {
          onRequestDecision(proposal, 'approve');
        }}
      >
        Approve
      </button>
    </div>
  );
}

export function ProposalCard({
  proposal,
  constraints,
  onRequestDecision,
}: Readonly<ProposalCardProps>) {
  return (
    <article
      className={`proposal-card proposal-card--${proposal.status}`}
      aria-labelledby={`proposal-title-${proposal.id}`}
    >
      <ProposalCardHeader proposal={proposal} />
      <ProposalMetricsGrid proposal={proposal} />
      <div>
        <h3 className="field-label" style={{ marginBottom: '0.35rem' }}>
          Why this transfer is recommended
        </h3>
        <ul className="proposal-reasons">
          {proposal.reasons.map((reason, idx) => (
            <li key={idx}>{reason}</li>
          ))}
        </ul>
      </div>
      <ProposalConstraintsList constraints={constraints} />
      <ProposalActionsFooter proposal={proposal} onRequestDecision={onRequestDecision} />
    </article>
  );
}
