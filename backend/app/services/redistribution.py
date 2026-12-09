"""Redistribution proposal generation, querying, and stateful approval/rejection."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

from app.data.records import ScenarioStore
from app.models.analytics import (
    ExpiryResponse,
    ForecastItem,
    ForecastResponse,
    RedistributionDecisionRequest,
    RedistributionDecisionResponse,
    RedistributionProposal,
    RedistributionResponse,
    RedistributionSummary,
)
from app.models.common import ProposalStatus
from app.services.forecasting import RiskThresholds
from app.services.redistribution_decisions import (
    ProposalDecisionOptions,
    execute_proposal_decision,
)
from app.services.redistribution_matcher import (
    MatchingWorkspace,
    ProposalCommitInput,
    RecipientCandidateLookup,
    RedistributionConfig,
    WorkspaceInitInput,
    commit_proposal,
    find_best_candidate,
    prepare_matching_workspace,
    rank_shortage_recipients,
)

__all__ = [
    "ProposalDecisionOptions",
    "RedistributionConfig",
    "RedistributionQuery",
    "apply_redistribution_decision",
    "build_redistribution_response",
    "ensure_proposals",
    "generate_redistribution_proposals",
]


@dataclass(frozen=True, slots=True)
class RedistributionQuery:
    """Filter and configuration options for listing redistribution proposals."""

    status_filter: ProposalStatus | None = None
    facility_id: str | None = None
    medicine_id: str | None = None
    thresholds: RiskThresholds | None = None
    config: RedistributionConfig | None = None


def _allocate_recipient_transfers(
    *,
    ws: MatchingWorkspace,
    rec_fc: ForecastItem,
    initial_need: int,
    cfg: RedistributionConfig,
    proposals: list[RedistributionProposal],
) -> None:
    med = ws.medicines_map.get(rec_fc.medicine_id)
    rec_fac = ws.fac_map.get(rec_fc.facility_id)
    if med is None or rec_fac is None or rec_fc.days_to_stockout is None:
        return

    created_at_iso = f"{ws.as_of_date.isoformat()}T08:00:00Z"
    remaining_need = initial_need
    while remaining_need > 0:
        best = find_best_candidate(
            RecipientCandidateLookup(
                ws=ws,
                rec_fac=rec_fac,
                med=med,
                rec_days=rec_fc.days_to_stockout,
                remaining_need=remaining_need,
                cfg=cfg,
            )
        )
        if best is None:
            break
        remaining_need -= best.quantity
        proposals.append(
            commit_proposal(
                ProposalCommitInput(
                    ws=ws,
                    best=best,
                    med=med,
                    proposal_idx=len(proposals) + 1,
                    cfg=cfg,
                    created_at_iso=created_at_iso,
                )
            )
        )


def generate_redistribution_proposals(
    store: ScenarioStore,
    *,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
    forecast_resp: ForecastResponse | None = None,
    expiry_resp: ExpiryResponse | None = None,
) -> list[RedistributionProposal]:
    """Compute prioritized, constraint-verified redistribution proposals across a store."""
    cfg = config or RedistributionConfig()
    effective_thresholds = thresholds or RiskThresholds()
    with store.lock:
        ws, forecasts = prepare_matching_workspace(
            WorkspaceInitInput(
                store=store,
                cfg=cfg,
                effective_thresholds=effective_thresholds,
                forecast_resp=forecast_resp,
                expiry_resp=expiry_resp,
            )
        )
        recipients = rank_shortage_recipients(forecasts, cfg, effective_thresholds)
        proposals: list[RedistributionProposal] = []
        for rec_fc, initial_need in recipients:
            _allocate_recipient_transfers(
                ws=ws,
                rec_fc=rec_fc,
                initial_need=initial_need,
                cfg=cfg,
                proposals=proposals,
            )

        proposals.sort(key=lambda p: (-p.priority_score, -p.expiry_benefit, p.id))
        return proposals


def ensure_proposals(
    store: ScenarioStore,
    *,
    thresholds: RiskThresholds | None = None,
    config: RedistributionConfig | None = None,
    forecast_resp: ForecastResponse | None = None,
    expiry_resp: ExpiryResponse | None = None,
) -> list[RedistributionProposal]:
    """Lazily compute and cache proposals on the ScenarioStore."""
    with store.lock:
        if store.proposals is None:
            store.proposals = generate_redistribution_proposals(
                store,
                thresholds=thresholds,
                config=config,
                forecast_resp=forecast_resp,
                expiry_resp=expiry_resp,
            )
        return store.proposals


def _matches_proposal_filter(
    proposal: RedistributionProposal,
    query: RedistributionQuery,
) -> bool:
    if query.status_filter and proposal.status != query.status_filter:
        return False
    if query.facility_id and query.facility_id not in (
        proposal.from_facility,
        proposal.to_facility,
    ):
        return False
    return not (query.medicine_id and proposal.medicine != query.medicine_id)


def _summarize_proposals(filtered: list[RedistributionProposal]) -> RedistributionSummary:
    counts = Counter(p.status for p in filtered)
    total_units = 0
    total_saved = 0
    for proposal in filtered:
        total_units += proposal.quantity
        total_saved += proposal.expiry_benefit
    return RedistributionSummary(
        total=len(filtered),
        pending=counts["pending"],
        approved=counts["approved"],
        rejected=counts["rejected"],
        total_units_proposed=total_units,
        total_expiry_units_saved=total_saved,
    )


def build_redistribution_response(
    store: ScenarioStore,
    query: RedistributionQuery | None = None,
) -> RedistributionResponse:
    """Return redistribution proposals filtered by optional query params + audit log."""
    opts = query or RedistributionQuery()
    with store.lock:
        all_proposals = ensure_proposals(
            store, thresholds=opts.thresholds, config=opts.config
        )
        filtered = [
            p for p in all_proposals if _matches_proposal_filter(p, opts)
        ]
        return RedistributionResponse(
            scenario=store.scenario,
            as_of_date=store.as_of_date.isoformat(),
            summary=_summarize_proposals(filtered),
            proposals=filtered,
            audit_log=list(store.audit_log),
        )


def apply_redistribution_decision(
    store: ScenarioStore,
    proposal_id: str,
    decision_request: RedistributionDecisionRequest,
    options: ProposalDecisionOptions | None = None,
) -> RedistributionDecisionResponse:
    """Approve or reject a pending proposal, updating inventory and audit log."""
    opts = options or ProposalDecisionOptions()
    with store.lock:
        proposals = ensure_proposals(
            store, thresholds=opts.thresholds, config=opts.config
        )
        return execute_proposal_decision(
            store, proposals, proposal_id, decision_request, opts.decided_at
        )
