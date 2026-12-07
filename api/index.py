"""Vercel Python Serverless Function entrypoint forwarding requests to FastAPI."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from fastapi import FastAPI


def _load_app() -> FastAPI:
    backend_dir = Path(__file__).resolve().parents[1] / "backend"
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))
    from app.main import app as fastapi_app

    return fastapi_app


app = _load_app()
