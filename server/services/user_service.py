"""Servicio de administracion de usuarios y roles (exclusivo del rol developer)."""

import sqlite3

from server.db.database import read_conn, transaction
from server.security import auth
from server.utils.validation import AppError, now_iso, require_int_id, require_text


def list_users() -> list[dict]:
    with read_conn() as conn:
        rows = conn.execute(
            """
            SELECT id, username, full_name, role, active, created_at, updated_at
            FROM users
            ORDER BY CASE role WHEN 'developer' THEN 0 ELSE 1 END, username COLLATE NOCASE ASC
            """
        ).fetchall()
    return [dict(r) for r in rows]


def get_user(user_id: int) -> dict:
    uid = require_int_id(user_id, "usuario")
    with read_conn() as conn:
        row = conn.execute(
            """
            SELECT id, username, full_name, role, active, created_at, updated_at
            FROM users
            WHERE id = ?
            """,
            (uid,),
        ).fetchone()
    if not row:
        raise AppError("Usuario no encontrado.", status_code=404, code="NOT_FOUND")
    return dict(row)


def create_user(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise AppError("Datos de usuario invalidos.")

    username = auth.validate_username(payload.get("username"))
    full_name = require_text(payload.get("full_name"), "Nombre completo", 80)
    role = (payload.get("role") or "local").strip().lower()
    if role not in auth.ALLOWED_ROLES:
        raise AppError("Rol invalido. Usa 'developer' o 'local'.")
    password = auth.validate_password(payload.get("password"), "Clave")

    pw_hash, pw_salt = auth.hash_secret(password)
    ts = now_iso()

    try:
        with transaction() as conn:
            cur = conn.execute(
                """
                INSERT INTO users (username, full_name, role, password_hash, password_salt, active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (username, full_name, role, pw_hash, pw_salt, ts, ts),
            )
            new_id = cur.lastrowid
    except sqlite3.IntegrityError:
        raise AppError(f"Ya existe un usuario llamado '{username}'. Elige otro nombre de usuario.")

    return get_user(new_id)


def update_user(user_id: int, payload: dict, acting_user_id: int) -> dict:
    uid = require_int_id(user_id, "usuario")
    if not isinstance(payload, dict):
        raise AppError("Datos de usuario invalidos.")

    existing = get_user(uid)
    username = auth.validate_username(payload.get("username", existing["username"]))
    full_name = require_text(payload.get("full_name", existing["full_name"]), "Nombre completo", 80)
    role = (payload.get("role", existing["role"]) or existing["role"]).strip().lower()
    if role not in auth.ALLOWED_ROLES:
        raise AppError("Rol invalido.")

    active = 1 if payload.get("active", bool(existing["active"])) else 0
    new_password = payload.get("password")
    ts = now_iso()

    with transaction() as conn:
        # Proteger siempre al menos un desarrollador activo
        if existing["role"] == "developer" and (role != "developer" or active == 0):
            other_devs = conn.execute(
                "SELECT COUNT(*) AS c FROM users WHERE role = 'developer' AND active = 1 AND id != ?",
                (uid,),
            ).fetchone()["c"]
            if other_devs == 0:
                raise AppError("Debe quedar al menos un usuario Desarrollador activo en el sistema.")

        if uid == acting_user_id and active == 0:
            raise AppError("No puedes desactivar tu propia cuenta mientras estas conectado.")

        try:
            if new_password and str(new_password).strip():
                clean_pw = auth.validate_password(new_password, "Nueva clave")
                pw_hash, pw_salt = auth.hash_secret(clean_pw)
                conn.execute(
                    """
                    UPDATE users
                    SET username = ?, full_name = ?, role = ?, active = ?,
                        password_hash = ?, password_salt = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (username, full_name, role, active, pw_hash, pw_salt, ts, uid),
                )
            else:
                conn.execute(
                    """
                    UPDATE users
                    SET username = ?, full_name = ?, role = ?, active = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (username, full_name, role, active, ts, uid),
                )
        except sqlite3.IntegrityError:
            raise AppError(f"Ya existe otro usuario llamado '{username}'.")

    if active == 0 or (new_password and str(new_password).strip() and uid != acting_user_id):
        auth.revoke_user_sessions(uid)

    return get_user(uid)


def delete_user(user_id: int, acting_user_id: int) -> dict:
    uid = require_int_id(user_id, "usuario")
    if uid == acting_user_id:
        raise AppError("No puedes eliminar tu propia cuenta mientras tienes sesion iniciada.")

    existing = get_user(uid)
    with transaction() as conn:
        if existing["role"] == "developer":
            other_devs = conn.execute(
                "SELECT COUNT(*) AS c FROM users WHERE role = 'developer' AND active = 1 AND id != ?",
                (uid,),
            ).fetchone()["c"]
            if other_devs == 0:
                raise AppError("Debe quedar al menos un usuario Desarrollador activo.")
        conn.execute("DELETE FROM users WHERE id = ?", (uid,))

    auth.revoke_user_sessions(uid)
    return {"id": uid, "deleted": True}
