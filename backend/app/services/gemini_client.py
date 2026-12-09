"""Structured Gemini API client and model-fallback execution."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import threading
import time
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from pydantic import ValidationError

from app.core.config import Settings
from app.models.analytics import ExplainResponse
from app.services.gemini_schemas import (
    GeminiAffectedFacility,
    GeminiAttemptConfig,
    GeminiExplainPayload,
    GeminiFactor,
    GeminiRecommendedAction,
    GeminiRequestContext,
    GeminiValidationError,
    resolve_use_vertexai,
    to_validated_explain_response,
)
from app.services.prompts import (
    SYSTEM_INSTRUCTION,
    build_explain_user_prompt,
)

__all__ = [
    "GeminiAffectedFacility",
    "GeminiExplainPayload",
    "GeminiFactor",
    "GeminiRecommendedAction",
    "GeminiRequestContext",
    "clear_deprecated_models",
    "invoke_gemini_sync",
    "resolve_use_vertexai",
    "try_gemini_models",
]

logger = logging.getLogger("medsupply")

_DEPRECATED_MODELS: set[str] = set()
_DEPRECATED_LOCK = threading.Lock()

GEMINI_MIN_TIMEOUT_MS = 10_000
GEMINI_TIMEOUT_BUFFER_MS = 2_000
MS_PER_SECOND = 1000
GEMINI_DEADLINE_FLOOR_SECONDS = 0.1
GEMINI_TEMPERATURE = 0.1


def clear_deprecated_models() -> None:
    """Reset session-cached deprecated Gemini model IDs."""
    with _DEPRECATED_LOCK:
        _DEPRECATED_MODELS.clear()


def is_deprecated_model_not_found(exc: Exception) -> bool:
    """Detect Google 404 model unavailability responses recommending a fallback."""
    text = str(exc).lower()
    markers = ("no longer available", "not found", "not_found")
    return "404" in text and any(marker in text for marker in markers)


def _retry_reason(exc: Exception) -> str | None:
    if is_deprecated_model_not_found(exc):
        return "deprecated"
    text = str(exc).lower()
    if any(m in text for m in ("429", "resource_exhausted", "503", "unavailable")):
        return "rate_limit"
    return None


def resolve_candidate_models(settings: Settings) -> list[str]:
    """Return ordered list of active Gemini models skipping deprecated primaries."""
    models_to_try: list[str] = []
    with _DEPRECATED_LOCK:
        if settings.gemini_model not in _DEPRECATED_MODELS:
            models_to_try.append(settings.gemini_model)
    fallback = settings.gemini_fallback_model
    if fallback and fallback not in models_to_try:
        models_to_try.append(fallback)
    return models_to_try


def invoke_gemini_sync(
    *,
    api_key: str,
    model_name: str,
    user_prompt: str,
    server_timeout_ms: int,
) -> GeminiExplainPayload:
    """Execute one structured Gemini generate_content call synchronously."""
    use_enterprise = resolve_use_vertexai(api_key)
    client = genai.Client(
        enterprise=use_enterprise,
        api_key=api_key,
        http_options=types.HttpOptions(
            timeout=server_timeout_ms,
            retry_options=types.HttpRetryOptions(attempts=1),
        ),
    )
    thinking_cfg = (
        types.ThinkingConfig(thinking_level=types.ThinkingLevel.MINIMAL)
        if model_name.startswith("gemini-3")
        else None
    )
    response = client.models.generate_content(
        model=model_name,
        contents=user_prompt,
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_INSTRUCTION,
            temperature=GEMINI_TEMPERATURE,
            response_mime_type="application/json",
            response_schema=GeminiExplainPayload,
            thinking_config=thinking_cfg,
        ),
    )
    if getattr(response, "parsed", None) is not None:
        return GeminiExplainPayload.model_validate(response.parsed)
    raw_text = getattr(response, "text", None)
    if not raw_text:
        raise GeminiValidationError.empty_response_body()
    parsed_json: Any = json.loads(raw_text)
    return GeminiExplainPayload.model_validate(parsed_json)


def _handle_gemini_api_error(
    exc: Exception,
    model_name: str,
    next_model: str | None,
    context_type: str,
) -> tuple[ExplainResponse | None, bool]:
    reason = _retry_reason(exc) if next_model else None
    if reason == "deprecated":
        with _DEPRECATED_LOCK:
            _DEPRECATED_MODELS.add(model_name)
    if reason and next_model:
        logger.info(
            "Primary Gemini model %s %s; retrying fallback %s",
            model_name,
            reason,
            next_model,
        )
        return None, True
    logger.warning(
        "Gemini call failed (model=%s, error=%s, code=%s, context=%s); falling back to rules",
        model_name,
        type(exc).__name__,
        getattr(exc, "code", None),
        context_type,
    )
    return None, False


async def _attempt_single_model(
    cfg: GeminiAttemptConfig,
    model_name: str,
    remaining_timeout: float,
    next_model: str | None,
) -> tuple[ExplainResponse | None, bool]:
    try:
        payload = await asyncio.wait_for(
            asyncio.to_thread(
                cfg.invoke_fn,
                api_key=cfg.api_key,
                model_name=model_name,
                user_prompt=cfg.user_prompt,
                server_timeout_ms=cfg.server_timeout_ms,
            ),
            timeout=remaining_timeout,
        )
        result = to_validated_explain_response(
            payload,
            allowed_facility_ids=cfg.known_fac_ids,
            allowed_reference_ids=cfg.known_ref_ids,
            generated_at=cfg.generated_at,
        )
    except TimeoutError:
        logger.warning(
            "Gemini call exceeded timeout (model=%s, context=%s); falling back to rules",
            model_name,
            cfg.request.context_type,
        )
        return None, False
    except (ValidationError, ValueError, json.JSONDecodeError) as exc:
        logger.warning(
            "Gemini output failed schema validation (error=%s, context=%s); falling back to rules",
            type(exc).__name__,
            cfg.request.context_type,
        )
        return None, False
    except (genai_errors.APIError, OSError, RuntimeError) as exc:
        return _handle_gemini_api_error(
            exc, model_name, next_model, cfg.request.context_type
        )
    else:
        logger.info(
            "Explain generated via Gemini (model=%s, context=%s, facility=%s, medicine=%s)",
            model_name,
            cfg.request.context_type,
            cfg.facts.focus_facility_id,
            cfg.facts.focus_medicine_id,
        )
        return result, False


async def try_gemini_models(ctx: GeminiRequestContext) -> ExplainResponse | None:
    """Iterate candidate Gemini models within time budget, returning validated output."""
    cfg = GeminiAttemptConfig(
        invoke_fn=ctx.invoke_fn,
        api_key=ctx.settings.gemini_api_key.get_secret_value().strip(),
        user_prompt=build_explain_user_prompt(ctx.facts),
        server_timeout_ms=max(
            GEMINI_MIN_TIMEOUT_MS,
            math.ceil(ctx.settings.ai_timeout_seconds * MS_PER_SECOND)
            + GEMINI_TIMEOUT_BUFFER_MS,
        ),
        facts=ctx.facts,
        request=ctx.request,
        known_fac_ids=ctx.known_fac_ids,
        known_ref_ids=ctx.known_ref_ids,
        generated_at=ctx.generated_at,
    )
    deadline = time.monotonic() + ctx.settings.ai_timeout_seconds
    models_to_try = resolve_candidate_models(ctx.settings)

    for index, model_name in enumerate(models_to_try):
        remaining = deadline - time.monotonic()
        if remaining <= GEMINI_DEADLINE_FLOOR_SECONDS:
            logger.warning(
                "Gemini explainer timed out (context=%s)", ctx.request.context_type
            )
            return None
        next_model = models_to_try[index + 1] if index + 1 < len(models_to_try) else None
        result, retry = await _attempt_single_model(cfg, model_name, remaining, next_model)
        if result is not None or not retry:
            return result
    return None
