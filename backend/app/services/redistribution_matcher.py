"""Re-export facade for constraint-checked donor/recipient matching helpers."""

from __future__ import annotations

from app.services.redistribution_candidates import (
    ProposalCommitInput,
    RecipientCandidateLookup,
    commit_proposal,
    find_best_candidate,
    rank_shortage_recipients,
)
from app.services.redistribution_constraints import (
    build_constraint_checks,
    build_reasons,
    evaluate_candidate,
)
from app.services.redistribution_models import (
    CandidateEvalInput,
    CandidateTransfer,
    MatchingWorkspace,
    RedistributionConfig,
    is_cold_chain_compatible,
)
from app.services.redistribution_workspace import (
    WorkspaceInitInput,
    prepare_matching_workspace,
)

__all__ = [
    "CandidateEvalInput",
    "CandidateTransfer",
    "MatchingWorkspace",
    "ProposalCommitInput",
    "RecipientCandidateLookup",
    "RedistributionConfig",
    "WorkspaceInitInput",
    "build_constraint_checks",
    "build_reasons",
    "commit_proposal",
    "evaluate_candidate",
    "find_best_candidate",
    "is_cold_chain_compatible",
    "prepare_matching_workspace",
    "rank_shortage_recipients",
]
