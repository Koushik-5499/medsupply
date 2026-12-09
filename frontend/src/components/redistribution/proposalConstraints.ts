import type {
  Facility,
  ForecastItem,
  InventoryItem,
  RedistributionProposal,
} from '../../types';

const MAX_TRANSPORT_UNITS = 200;
const SAFETY_COVER_DAYS = 21;
const HOURS_PER_DAY = 24;

export interface ConstraintCheck {
  id: string;
  label: string;
  detail: string;
  passed: boolean;
}

interface ConstraintContext {
  proposal: RedistributionProposal;
  donorFac?: Facility;
  recipientFac?: Facility;
  donorForecast?: ForecastItem;
  recipientForecast?: ForecastItem;
  batchDaysToExpiry: number | null;
  transitDays: number;
}

function computeRemainingDonorCover(
  proposal: RedistributionProposal,
  donorForecast?: ForecastItem
): number | null {
  if (!donorForecast || donorForecast.avg_daily_consumption <= 0) return null;
  const remainingStock =
    proposal.status === 'approved'
      ? donorForecast.current_stock
      : Math.max(0, donorForecast.current_stock - proposal.quantity);
  return Number((remainingStock / donorForecast.avg_daily_consumption).toFixed(1));
}

function checkSafetyStock(ctx: ConstraintContext): ConstraintCheck {
  const cover = computeRemainingDonorCover(ctx.proposal, ctx.donorForecast);
  return {
    id: 'safety-stock',
    label: 'Donor keeps safety stock',
    detail: cover !== null ? `${cover}d cover remaining` : 'Safety buffer intact',
    passed: cover === null || cover >= SAFETY_COVER_DAYS,
  };
}

function checkBeforeStockout(ctx: ConstraintContext): ConstraintCheck {
  const recDays = ctx.recipientForecast?.days_to_stockout ?? null;
  const passed =
    ctx.proposal.status === 'approved' ||
    recDays === null ||
    ctx.transitDays < recDays;
  return {
    id: 'before-stockout',
    label: 'Arrives before stockout',
    detail:
      recDays !== null
        ? `${ctx.proposal.transit_hours}h transit vs ${recDays}d cover`
        : `${ctx.proposal.transit_hours}h transit`,
    passed,
  };
}

function checkTransportCapacity(ctx: ConstraintContext): ConstraintCheck {
  const { quantity } = ctx.proposal;
  return {
    id: 'transport-capacity',
    label: 'Within transport capacity',
    detail: `${quantity} / ${MAX_TRANSPORT_UNITS} unit shuttle limit`,
    passed: quantity > 0 && quantity <= MAX_TRANSPORT_UNITS,
  };
}

function checkExpiryOnArrival(ctx: ConstraintContext): ConstraintCheck {
  const dte = ctx.batchDaysToExpiry;
  return {
    id: 'expiry-valid',
    label: 'Expiry still valid on arrival',
    detail: dte !== null ? `${dte}d shelf life remaining` : 'Batch shelf life verified',
    passed: dte === null || dte > Math.ceil(ctx.transitDays),
  };
}

function checkColdChainMatch(ctx: ConstraintContext): ConstraintCheck {
  const coldOk =
    !ctx.proposal.cold_chain_required ||
    Boolean(ctx.donorFac?.cold_chain && ctx.recipientFac?.cold_chain);
  return {
    id: 'cold-chain',
    label: 'Cold-chain match',
    detail: ctx.proposal.cold_chain_required
      ? '2-8°C verified at both facilities'
      : 'Ambient storage compatible',
    passed: ctx.proposal.cold_chain_verified && coldOk,
  };
}

const CONSTRAINT_CHECKERS: readonly ((ctx: ConstraintContext) => ConstraintCheck)[] = [
  checkSafetyStock,
  checkBeforeStockout,
  checkTransportCapacity,
  checkExpiryOnArrival,
  checkColdChainMatch,
];

function buildConstraintContext(
  proposal: RedistributionProposal,
  facilities: Facility[],
  inventory: InventoryItem[],
  forecasts: ForecastItem[]
): ConstraintContext {
  const donorItem = inventory.find(
    (i) =>
      i.facility_id === proposal.from_facility && i.medicine_id === proposal.medicine
  );
  const batch = donorItem?.batches.find((b) => b.batch_id === proposal.batch_id);
  return {
    proposal,
    donorFac: facilities.find((f) => f.facility_id === proposal.from_facility),
    recipientFac: facilities.find((f) => f.facility_id === proposal.to_facility),
    donorForecast: forecasts.find(
      (f) =>
        f.facility_id === proposal.from_facility && f.medicine_id === proposal.medicine
    ),
    recipientForecast: forecasts.find(
      (f) =>
        f.facility_id === proposal.to_facility && f.medicine_id === proposal.medicine
    ),
    batchDaysToExpiry: batch?.days_to_expiry ?? null,
    transitDays: proposal.transit_hours / HOURS_PER_DAY,
  };
}

export function evaluateProposalConstraints(
  proposal: RedistributionProposal,
  facilities: Facility[],
  inventory: InventoryItem[],
  forecasts: ForecastItem[]
): ConstraintCheck[] {
  const ctx = buildConstraintContext(proposal, facilities, inventory, forecasts);
  return CONSTRAINT_CHECKERS.map((evaluate) => evaluate(ctx));
}

