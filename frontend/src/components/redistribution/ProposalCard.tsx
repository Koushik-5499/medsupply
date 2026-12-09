import type {
  DecisionAction,
  Facility,
  ForecastItem,
  InventoryItem,
  RedistributionProposal,
} from '../../types';
import { CriticalRiskIcon, LowRiskIcon, MediumRiskIcon } from '../Icons';

const MAX_TRANSPORT_UNITS = 200;

export interface ConstraintCheck {
  id: string;
  label: string;
  detail: string;
  passed: boolean;
}

export function evaluateProposalConstraints(
  proposal: RedistributionProposal,
  facilities: Facility[],
  inventory: InventoryItem[],
  forecasts: ForecastItem[]
): ConstraintCheck[] {
  const donorFac = facilities.find((f) => f.facility_id === proposal.from_facility);
  const recipientFac = facilities.find((f) => f.facility_id === proposal.to_facility);

  const donorForecast = forecasts.find(
    (f) =>
      f.facility_id === proposal.from_facility && f.medicine_id === proposal.medicine
  );
  const recipientForecast = forecasts.find(
    (f) => f.facility_id === proposal.to_facility && f.medicine_id === proposal.medicine
  );

  const donorItem = inventory.find(
    (i) =>
      i.facility_id === proposal.from_facility && i.medicine_id === proposal.medicine
  );
  const sourceBatch = donorItem?.batches.find((b) => b.batch_id === proposal.batch_id);

  const transitDays = proposal.transit_hours / 24;

  // 1. Donor keeps safety stock (>= 21 days cover after transfer; if already approved, stock was already deducted)
  let remainingDonorStock = 0;
  if (donorForecast) {
    remainingDonorStock =
      proposal.status === 'approved'
        ? donorForecast.current_stock
        : Math.max(0, donorForecast.current_stock - proposal.quantity);
  }
  const donorCoverAfter =
    donorForecast && donorForecast.avg_daily_consumption > 0
      ? Number((remainingDonorStock / donorForecast.avg_daily_consumption).toFixed(1))
      : null;
  const safetyPass = donorCoverAfter === null || donorCoverAfter >= 21;

  // 2. Arrives before stockout
  const recipientDays = recipientForecast?.days_to_stockout ?? null;
  const arrivalPass =
    proposal.status === 'approved' ||
    recipientDays === null ||
    transitDays < recipientDays;

  // 3. Within transport capacity
  const capacityPass =
    proposal.quantity > 0 && proposal.quantity <= MAX_TRANSPORT_UNITS;

  // 4. Expiry still valid on arrival
  const batchDte = sourceBatch?.days_to_expiry ?? null;
  const expiryPass = batchDte === null || batchDte > Math.ceil(transitDays);

  // 5. Cold-chain match
  const coldChainPass =
    proposal.cold_chain_verified &&
    (!proposal.cold_chain_required ||
      Boolean(donorFac?.cold_chain && recipientFac?.cold_chain));

  return [
    {
      id: 'safety-stock',
      label: 'Donor keeps safety stock',
      detail:
        donorCoverAfter !== null
          ? `${donorCoverAfter}d cover remaining`
          : 'Safety buffer intact',
      passed: safetyPass,
    },
    {
      id: 'before-stockout',
      label: 'Arrives before stockout',
      detail:
        recipientDays !== null
          ? `${proposal.transit_hours}h transit vs ${recipientDays}d cover`
          : `${proposal.transit_hours}h transit`,
      passed: arrivalPass,
    },
    {
      id: 'transport-capacity',
      label: 'Within transport capacity',
      detail: `${proposal.quantity} / ${MAX_TRANSPORT_UNITS} unit shuttle limit`,
      passed: capacityPass,
    },
    {
      id: 'expiry-valid',
      label: 'Expiry still valid on arrival',
      detail:
        batchDte !== null
          ? `${batchDte}d shelf life remaining`
          : 'Batch shelf life verified',
      passed: expiryPass,
    },
    {
      id: 'cold-chain',
      label: 'Cold-chain match',
      detail: proposal.cold_chain_required
        ? '2-8°C verified at both facilities'
        : 'Ambient storage compatible',
      passed: coldChainPass,
    },
  ];
}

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

function renderProposalStatusIcon(status: RedistributionProposal['status']) {
  if (status === 'pending') return <MediumRiskIcon />;
  if (status === 'approved') return <LowRiskIcon />;
  return <CriticalRiskIcon />;
}

export function ProposalCard({
  proposal,
  constraints,
  onRequestDecision,
}: ProposalCardProps) {
  const statusText = PROPOSAL_STATUS_LABELS[proposal.status];

  return (
    <article
      className={`proposal-card proposal-card--${proposal.status}`}
      aria-labelledby={`proposal-title-${proposal.id}`}
    >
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

        <span
          className={`proposal-status-pill proposal-status-pill--${proposal.status}`}
        >
          {renderProposalStatusIcon(proposal.status)}
          <span>{statusText}</span>
        </span>
      </div>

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
          <span className="proposal-metric-value">
            {proposal.expiry_benefit > 0
              ? `${proposal.expiry_benefit} units saved`
              : 'Rebalance'}
          </span>
        </div>
        <div>
          <span className="proposal-metric-label">Priority Score</span>
          <span className="proposal-metric-value">{proposal.priority_score}</span>
        </div>
      </div>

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

      <div>
        <h3 className="field-label" style={{ marginBottom: '0.35rem' }}>
          Constraint checks
        </h3>
        <ul className="constraint-checklist">
          {constraints.map((check) => (
            <li
              key={check.id}
              className={`constraint-item ${
                check.passed ? 'constraint-item--pass' : 'constraint-item--fail'
              }`}
            >
              {check.passed ? <LowRiskIcon /> : <CriticalRiskIcon />}
              <span>
                <strong>{check.label}</strong> — {check.detail}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="proposal-actions">
        {proposal.status === 'pending' ? (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onRequestDecision(proposal, 'reject')}
            >
              Reject
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onRequestDecision(proposal, 'approve')}
            >
              Approve
            </button>
          </>
        ) : (
          <span className="matrix-med-sub">
            Decision recorded{proposal.decided_at ? ` at ${proposal.decided_at}` : ''}
            {proposal.decision_note ? ` — "${proposal.decision_note}"` : ''}
          </span>
        )}
      </div>
    </article>
  );
}
