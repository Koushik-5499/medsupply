"""Environment-backed runtime settings and CORS validation rules."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_sample_data_dir() -> Path:
    return Path(__file__).resolve().parents[3] / "sample_data"


class OriginValidationError(ValueError):
    """Raised when ALLOWED_ORIGINS configuration violates CORS safety policy."""

    @classmethod
    def empty(cls) -> "OriginValidationError":
        """Create error for missing ALLOWED_ORIGINS values."""
        return cls("ALLOWED_ORIGINS must specify at least one explicit origin.")

    @classmethod
    def wildcard(cls) -> "OriginValidationError":
        """Create error when a wildcard '*' origin is supplied."""
        return cls("Wildcard CORS origins ('*') are not allowed.")

    @classmethod
    def invalid_scheme(cls, origin: str) -> "OriginValidationError":
        """Create error when an origin lacks an http:// or https:// prefix."""
        return cls(f"CORS origin '{origin}' must use http:// or https:// scheme.")


class Settings(BaseSettings):
    """Application settings loaded from environment variables or .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "medsupply-api"
    app_version: str = "1.0.0"
    gemini_api_key: SecretStr = Field(default=SecretStr(""))
    gemini_model: str = "gemini-2.5-flash"
    gemini_use_vertexai: bool | None = None
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    api_shared_secret: SecretStr = Field(default=SecretStr(""))
    rate_limit: str = "100/minute"
    explain_rate_limit: str = "12/minute"
    upload_rate_limit: str = "6/minute"
    decision_rate_limit: str = "30/minute"
    log_level: str = "INFO"
    default_scenario: Literal["challenge", "extended"] = "challenge"
    sample_data_dir: Path = Field(default_factory=_default_sample_data_dir)
    frontend_dist_dir: Path | None = None
    max_upload_bytes: int = 1024 * 1024
    max_upload_rows: int = 5000
    risk_critical_days: float = 4.0
    risk_high_days: float = 7.0
    risk_medium_days: float = 14.0
    expiry_horizon_days: int = 30
    ai_timeout_seconds: float = 8.0
    ai_cache_ttl_seconds: float = 120.0
    gemini_fallback_model: str = "gemini-3.5-flash-lite"

    @field_validator("allowed_origins")
    @classmethod
    def validate_allowed_origins(cls, value: str) -> str:
        """Disallow wildcard '*' CORS entries and require explicit HTTP(S) origins."""
        origins = [item.strip() for item in value.split(",") if item.strip()]
        if not origins:
            raise OriginValidationError.empty()
        for origin in origins:
            if "*" in origin:
                raise OriginValidationError.wildcard()
            if not origin.startswith(("http://", "https://")):
                raise OriginValidationError.invalid_scheme(origin)
        return ",".join(origins)

    @property
    def parsed_allowed_origins(self) -> list[str]:
        """Split comma-separated CORS origins into a clean non-empty list."""
        return [
            origin.strip()
            for origin in self.allowed_origins.split(",")
            if origin.strip()
        ]

    @property
    def has_gemini_key(self) -> bool:
        """Return True when a non-empty Gemini API key is configured."""
        return bool(self.gemini_api_key.get_secret_value().strip())

    @property
    def has_shared_secret(self) -> bool:
        """Return True when API shared-secret enforcement is enabled."""
        return bool(self.api_shared_secret.get_secret_value().strip())

    @property
    def resolved_frontend_dist_dir(self) -> Path | None:
        """Return built frontend dist directory when present for single-origin hosting."""
        if self.frontend_dist_dir is not None:
            index_path = self.frontend_dist_dir / "index.html"
            return self.frontend_dist_dir if index_path.is_file() else None
        candidate = Path(__file__).resolve().parents[3] / "frontend" / "dist"
        return candidate if (candidate / "index.html").is_file() else None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()


def clear_settings_cache() -> None:
    """Reset settings cache (used in automated tests)."""
    get_settings.cache_clear()
