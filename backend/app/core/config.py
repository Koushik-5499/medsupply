from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_sample_data_dir() -> Path:
    return Path(__file__).resolve().parents[3] / "sample_data"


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
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    api_shared_secret: SecretStr = Field(default=SecretStr(""))
    rate_limit: str = "100/minute"
    log_level: str = "INFO"
    default_scenario: Literal["challenge", "extended"] = "challenge"
    sample_data_dir: Path = Field(default_factory=_default_sample_data_dir)
    max_upload_bytes: int = 500 * 1024
    risk_critical_days: float = 4.0
    risk_high_days: float = 7.0
    risk_medium_days: float = 14.0
    expiry_horizon_days: int = 30
    ai_timeout_seconds: float = 8.0
    ai_cache_ttl_seconds: float = 120.0
    gemini_fallback_model: str = "gemini-3.5-flash-lite"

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


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()


def clear_settings_cache() -> None:
    """Reset settings cache (used in automated tests)."""
    get_settings.cache_clear()

