import logging
from typing import Iterable


class SecretRedactionFilter(logging.Filter):
    """Scrub configured secrets if they ever appear inside log messages."""

    def __init__(self, secrets: Iterable[str]) -> None:
        super().__init__()
        self._secrets = [s for s in secrets if s]

    def filter(self, record: logging.LogRecord) -> bool:
        msg = record.getMessage()
        for secret in self._secrets:
            if secret in msg:
                msg = msg.replace(secret, "[REDACTED]")
        record.msg = msg
        record.args = ()
        return True


def configure_logging(
    level: str = "INFO", secrets_to_redact: Iterable[str] = ()
) -> logging.Logger:
    """Configure application logger with secret redaction."""
    log_level = getattr(logging, level.upper(), logging.INFO)
    logger = logging.getLogger("medsupply")
    logger.setLevel(log_level)

    if not logger.handlers:
        handler = logging.StreamHandler()
        formatter = logging.Formatter(
            fmt="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
            datefmt="%Y-%m-%dT%H:%M:%SZ",
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)

    # Refresh redaction filters so updated test settings never leak
    for handler in logger.handlers:
        handler.filters = [
            f for f in handler.filters if not isinstance(f, SecretRedactionFilter)
        ]
        handler.addFilter(SecretRedactionFilter(secrets_to_redact))

    return logger
