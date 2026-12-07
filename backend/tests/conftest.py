from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, clear_settings_cache
from app.main import create_app


@pytest.fixture()
def client() -> Iterator[TestClient]:
    """Fresh FastAPI TestClient per test with isolated in-memory repository."""
    clear_settings_cache()
    app = create_app(Settings(_env_file=None))
    with TestClient(app) as test_client:
        yield test_client

