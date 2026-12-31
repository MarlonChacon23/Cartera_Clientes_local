"""Autenticacion multiusuario con roles (developer / local), scrypt, sesiones HttpOnly y rate limiting."""

import hashlib
import hmac
import secrets
import threading
import time
from http.cookies import SimpleCookie

from server import config
from server.db.database import read_conn, transaction
from server.utils.validation import AppError, now_iso, optional_text, require_text

SESSION_COOKIE_NAME = "cartera_session"
ALLOWED_ROLES = {"developer", "local"}

_AUTH_LOCK = threading.RLock()
_SESSIONS: dict[str, dict] = {}
_FAILED_ATTEMPTS: dict[str, list[float]] = {}
_LOCKED_UNTIL: dict[str, float] = {}


def hash_secret(secret: str, salt_hex: str | None = None) -> tuple[str, str]:
    """Deriva un hash seguro usando scrypt con salt aleatorio."""
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    derived = hashlib.scrypt(
        secret.encode("utf-8"),
        salt=salt,
        n=2**14,
        r=8,
        p=1,
        dklen=32,
    )
    return derived.hex(), salt.hex()


hash_pin = hash_secret


def verify_secret_hash(secret: str, stored_hash: str, stored_salt: str) -> bool:
    if not stored_hash or not stored_salt:
        return False
    computed, _ = hash_secret(secret, stored_salt)
    return hmac.compare_digest(computed, stored_hash)


def validate_password(secret: str | None, field_name: str = "Clave") -> str:
    cleaned = (secret or "").strip() if isinstance(secret, str) else ""
    if len(cleaned) < 4 or len(cleaned) > 64:
        raise AppError(f"El campo '{field_name}' debe tener entre 4 y 64 caracteres.")
    return cleaned


def validate_username(username: str | None) -> str:
    cleaned = require_text(username, "Usuario", 40)
    if " " in cleaned:
        raise AppError("El nombre de usuario no debe contener espacios.")
    return cleaned


def _get_business_name() -> str:
    with read_conn() as conn:
        row = conn.execute(
            "SELECT value FROM settings WHERE key = 'business_name'"
        ).fetchone()
    return row["value"] if row else "Tienda de Mascotas & Concentrados"


def has_any_users() -> bool:
    with read_conn() as conn:
        row = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()
    return bool(row and row["c"] > 0)


def _cleanup_sessions() -> None:
    now = time.time()
    expired = [tok for tok, meta in _SESSIONS.items() if meta["exp"] <= now]
    for tok in expired:
        _SESSIONS.pop(tok, None)


def create_session(user: dict) -> str:
    with _AUTH_LOCK:
        _cleanup_sessions()
        token = secrets.token_urlsafe(32)
        _SESSIONS[token] = {
            "user_id": user["id"],
            "username": user["username"],
            "full_name": user["full_name"],
            "role": user["role"],
            "exp": time.time() + config.SESSION_TTL_SECONDS,
        }
        return token


def revoke_session(token: str | None) -> None:
    if not token:
        return
    with _AUTH_LOCK:
        _SESSIONS.pop(token, None)


def revoke_user_sessions(user_id: int) -> None:
    with _AUTH_LOCK:
        to_remove = [tok for tok, meta in _SESSIONS.items() if meta["user_id"] == user_id]
        for tok in to_remove:
            _SESSIONS.pop(tok, None)


def revoke_all_sessions() -> None:
    with _AUTH_LOCK:
        _SESSIONS.clear()


def extract_session_token(cookie_header: str | None) -> str | None:
    if not cookie_header:
        return None
    cookie = SimpleCookie()
    try:
        cookie.load(cookie_header)
    except Exception:
        return None
    morsel = cookie.get(SESSION_COOKIE_NAME)
    return morsel.value if morsel else None


def get_session_user(cookie_header: str | None) -> dict | None:
    """Retorna el usuario autenticado actual desde la cookie verificando que siga activo en SQLite."""
    if not has_any_users():
        return None
    token = extract_session_token(cookie_header)
    if not token:
        return None

    with _AUTH_LOCK:
        _cleanup_sessions()
        meta = _SESSIONS.get(token)
        if not meta or meta["exp"] <= time.time():
            return None
        user_id = meta["user_id"]

    # Confirmar estado y rol actual en base de datos
    with read_conn() as conn:
        row = conn.execute(
            "SELECT id, username, full_name, role, active FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if not row or not row["active"]:
        revoke_session(token)
        return None

    user = {
        "id": row["id"],
        "username": row["username"],
        "full_name": row["full_name"],
        "role": row["role"],
    }
    with _AUTH_LOCK:
        if token in _SESSIONS:
            _SESSIONS[token].update({
                "username": user["username"],
                "full_name": user["full_name"],
                "role": user["role"],
                "exp": time.time() + config.SESSION_TTL_SECONDS,
            })
    return user


def is_authenticated(cookie_header: str | None) -> bool:
    return get_session_user(cookie_header) is not None


def require_role(user: dict | None, allowed_roles: tuple[str, ...] | set[str]) -> None:
    """Lanza 403 Forbidden si el usuario no posee uno de los roles permitidos."""
    if not user:
        raise AppError("Debes iniciar sesion para continuar.", status_code=401, code="AUTH_REQUIRED")
    if user.get("role") not in allowed_roles:
        raise AppError(
            "Esta accion esta reservada solo para el administrador / desarrollador.",
            status_code=403,
            code="FORBIDDEN",
        )


def require_developer(user: dict | None) -> None:
    require_role(user, ("developer",))


def get_auth_status(cookie_header: str | None) -> dict:
    initialized = has_any_users()
    user = get_session_user(cookie_header) if initialized else None
    return {
        "initialized": initialized,
        "authenticated": user is not None,
        "user": user,
        "business_name": _get_business_name(),
    }


def build_session_cookie(token: str, max_age: int | None = None) -> str:
    age = config.SESSION_TTL_SECONDS if max_age is None else max_age
    return (
        f"{SESSION_COOKIE_NAME}={token}; HttpOnly; SameSite=Strict; "
        f"Path=/; Max-Age={age}"
    )


def clear_session_cookie() -> str:
    return f"{SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"


def provision_user_cli(
    username: str,
    password: str,
    full_name: str,
    role: str = "developer",
    overwrite: bool = False,
) -> dict:
    """Crea o restablece un usuario SOLO desde la herramienta de consola del desarrollador."""
    clean_user = validate_username(username)
    clean_pass = validate_password(password, "Clave")
    clean_name = optional_text(full_name, "Nombre", 80) or clean_user
    clean_role = (role or "local").strip().lower()
    if clean_role not in ALLOWED_ROLES:
        raise AppError("Rol invalido. Usa 'developer' o 'local'.")

    pw_hash, pw_salt = hash_secret(clean_pass)
    ts = now_iso()

    with transaction() as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE username = ? COLLATE NOCASE",
            (clean_user,),
        ).fetchone()

        if existing:
            if not overwrite:
                raise AppError(f"El usuario '{clean_user}' ya existe.")
            conn.execute(
                """
                UPDATE users
                SET full_name = ?, role = ?, password_hash = ?, password_salt = ?, active = 1, updated_at = ?
                WHERE id = ?
                """,
                (clean_name, clean_role, pw_hash, pw_salt, ts, existing["id"]),
            )
            uid = existing["id"]
        else:
            cur = conn.execute(
                """
                INSERT INTO users (username, full_name, role, password_hash, password_salt, active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (clean_user, clean_name, clean_role, pw_hash, pw_salt, ts, ts),
            )
            uid = cur.lastrowid

        conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('auth_configured', '1')")
        conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_enabled', '1')")

    revoke_user_sessions(uid)
    return {"id": uid, "username": clean_user, "full_name": clean_name, "role": clean_role}


def login(username: str, password: str, client_ip: str = "127.0.0.1") -> tuple[str, dict]:
    """Valida usuario + clave aplicando proteccion contra fuerza bruta."""
    now = time.time()
    with _AUTH_LOCK:
        locked_until = _LOCKED_UNTIL.get(client_ip, 0)
        if locked_until > now:
            remaining = int(locked_until - now) + 1
            raise AppError(
                f"Demasiados intentos fallidos. Espera {remaining} segundos e intenta de nuevo.",
                status_code=429,
                code="TOO_MANY_ATTEMPTS",
            )

    if not has_any_users():
        raise AppError("Primero realiza la configuracion inicial de usuarios.", status_code=400, code="SETUP_REQUIRED")

    if not isinstance(username, str) or not username.strip() or not isinstance(password, str) or not password.strip():
        raise AppError("Ingresa tu usuario y clave.", status_code=400)

    clean_user = username.strip()
    clean_pass = password.strip()

    with read_conn() as conn:
        row = conn.execute(
            """
            SELECT id, username, full_name, role, password_hash, password_salt, active
            FROM users
            WHERE username = ? COLLATE NOCASE
            """,
            (clean_user,),
        ).fetchone()

    if row and row["active"] and verify_secret_hash(clean_pass, row["password_hash"], row["password_salt"]):
        with _AUTH_LOCK:
            _FAILED_ATTEMPTS.pop(client_ip, None)
            _LOCKED_UNTIL.pop(client_ip, None)
        user = {
            "id": row["id"],
            "username": row["username"],
            "full_name": row["full_name"],
            "role": row["role"],
        }
        token = create_session(user)
        return token, user

    with _AUTH_LOCK:
        attempts = [t for t in _FAILED_ATTEMPTS.get(client_ip, []) if now - t < config.PIN_LOCKOUT_SECONDS]
        attempts.append(now)
        _FAILED_ATTEMPTS[client_ip] = attempts
        remaining_tries = config.MAX_PIN_ATTEMPTS - len(attempts)
        if remaining_tries <= 0:
            _LOCKED_UNTIL[client_ip] = now + config.PIN_LOCKOUT_SECONDS
            _FAILED_ATTEMPTS[client_ip] = []
            raise AppError(
                "Usuario o clave incorrectos. Acceso bloqueado temporalmente por 5 minutos.",
                status_code=429,
                code="TOO_MANY_ATTEMPTS",
            )
        raise AppError(
            f"Usuario o clave incorrectos. Te quedan {remaining_tries} intento(s).",
            status_code=401,
            code="INVALID_CREDENTIALS",
        )


def reset_rate_limits() -> None:
    """Usado en pruebas automatizadas para limpiar estado en memoria."""
    with _AUTH_LOCK:
        _SESSIONS.clear()
        _FAILED_ATTEMPTS.clear()
        _LOCKED_UNTIL.clear()
