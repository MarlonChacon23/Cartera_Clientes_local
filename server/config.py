"""Configuracion central del servidor y rutas del proyecto."""

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT_DIR / "public"
DATA_DIR = Path(os.environ.get("CARTERA_DATA_DIR", str(ROOT_DIR / "data")))
DB_PATH = Path(os.environ.get("CARTERA_DB_PATH", str(DATA_DIR / "cartera.sqlite")))

HOST = os.environ.get("CARTERA_HOST", "127.0.0.1")
PORT = int(os.environ.get("CARTERA_PORT", "3000"))

MAX_BODY_BYTES = 1 * 1024 * 1024  # 1 MB
SESSION_TTL_SECONDS = 12 * 60 * 60  # 12 horas
MAX_PIN_ATTEMPTS = 5
PIN_LOCKOUT_SECONDS = 5 * 60  # 5 minutos
