"""Capa de conexion segura a SQLite con modo WAL, claves foraneas y respaldos."""

import sqlite3
import tempfile
import threading
from contextlib import contextmanager
from pathlib import Path

from server import config
from server.db.schema import DEFAULT_SETTINGS, SCHEMA_SQL

_DB_LOCK = threading.RLock()


def _ensure_data_dir(db_path: Path) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    """Abre una conexion SQLite configurada para integridad y concurrencia local."""
    path = db_path or config.DB_PATH
    _ensure_data_dir(path)
    conn = sqlite3.connect(str(path), timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    return conn


@contextmanager
def transaction(db_path: Path | None = None):
    """Ejecuta operaciones dentro de una transaccion ACID protegida por lock."""
    with _DB_LOCK:
        conn = get_connection(db_path)
        try:
            conn.execute("BEGIN IMMEDIATE;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


@contextmanager
def read_conn(db_path: Path | None = None):
    """Abre una conexion de solo lectura segura."""
    with _DB_LOCK:
        conn = get_connection(db_path)
        try:
            yield conn
        finally:
            conn.close()


def _apply_migrations(conn: sqlite3.Connection) -> None:
    """Aplica migraciones incrementales seguras sin perder datos existentes."""
    for table, col_def in (
        ("customers", "identification TEXT NOT NULL DEFAULT ''"),
        ("products", "code TEXT NOT NULL DEFAULT ''"),
        ("invoices", "access_key TEXT NOT NULL DEFAULT ''"),
        ("invoices", "created_by TEXT NOT NULL DEFAULT ''"),
        ("payments", "created_by TEXT NOT NULL DEFAULT ''"),
    ):
        cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
        col_name = col_def.split()[0]
        if col_name not in cols:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {col_def}")

    conn.execute("CREATE INDEX IF NOT EXISTS idx_customers_ident ON customers(identification)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_invoices_access_key ON invoices(access_key)")


def init_db(db_path: Path | None = None) -> None:
    """Crea tablas, indices, migraciones y configuracion inicial si no existen."""
    with transaction(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        _apply_migrations(conn)
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (key, value),
            )


def create_backup_bytes(db_path: Path | None = None) -> bytes:
    """Genera una copia consistente de la base de datos usando SQLite Online Backup API."""
    with _DB_LOCK:
        src = get_connection(db_path)
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".sqlite", delete=False) as tmp:
                tmp_path = Path(tmp.name)
            dst = sqlite3.connect(str(tmp_path))
            try:
                src.backup(dst)
            finally:
                dst.close()
            return tmp_path.read_bytes()
        finally:
            src.close()
            if tmp_path and tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
