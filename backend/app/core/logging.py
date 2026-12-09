"""Structured JSON logging configuration with automatic secret redaction."""

import json
import logging
import re
from collections.abc import Iterable
from datetime import UTC, datetime

_AUTH_TOKEN_PATTERN = re.compile(
    r"(?i)\b(bearer\s+|x-api-key[=:]\s*|x-api-secret[=:]\s*)([^\s,;\"']+)"
)


class SecretRedactionFilter(logging.Filter):
    """Scrub configured secrets and auth header tokens from log records."""

    def __init__(self, secrets: Iterable[str]) -> None:
        """Store non-empty secrets that should be masked in log output."""
        super().__init__()
        self._secrets = [s for s in secrets if s]

    def filter(self, record: logging.LogRecord) -> bool:
        """Redact configured secrets and bearer/API auth headers in log messages."""
        msg = record.getMessage()
        for secret in self._secrets:
            if secret in msg:
                msg = msg.replace(secret, "[REDACTED]")
        msg = _AUTH_TOKEN_PATTERN.sub(r"\1[REDACTED]", msg)
        record.msg = msg
        record.args = ()
        return True


class _StructuredJsonFormatter(logging.Formatter):
    """Emit structured JSON logs without stack traces or unredacted sensitive fields."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        return json.dumps(payload, ensure_ascii=True)


def configure_logging(
    level: str = "INFO", secrets_to_redact: Iterable[str] = ()
) -> logging.Logger:
    """Configure structured JSON logger with automatic secret redaction."""
    log_level = getattr(logging, level.upper(), logging.INFO)
    logger = logging.getLogger("medsupply")
    logger.setLevel(log_level)

    if not logger.handlers:
        stream_handler = logging.StreamHandler()
        stream_handler.setFormatter(_StructuredJsonFormatter())
        logger.addHandler(stream_handler)

    for existing_handler in logger.handlers:
        existing_handler.setFormatter(_StructuredJsonFormatter())
        existing_handler.filters = [
            f
            for f in existing_handler.filters
            if not isinstance(f, SecretRedactionFilter)
        ]
        existing_handler.addFilter(SecretRedactionFilter(secrets_to_redact))

    return logger
