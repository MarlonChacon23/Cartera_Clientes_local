"""Servicio de configuracion del local y respaldos."""

from server.db.database import create_backup_bytes, read_conn, transaction
from server.utils.validation import AppError, optional_text, require_text

PUBLIC_SETTING_KEYS = (
    "business_name",
    "business_phone",
    "business_address",
    "currency_symbol",
    "currency_decimals",
    "receipt_footer",
    "pin_enabled",
    "auth_username",
)


def get_settings() -> dict:
    with read_conn() as conn:
        rows = conn.execute(
            "SELECT key, value FROM settings WHERE key IN ({})".format(
                ",".join("?" for _ in PUBLIC_SETTING_KEYS)
            ),
            PUBLIC_SETTING_KEYS,
        ).fetchall()
    data = {r["key"]: r["value"] for r in rows}
    return {
        "business_name": data.get("business_name", "Tienda de Mascotas"),
        "business_phone": data.get("business_phone", ""),
        "business_address": data.get("business_address", ""),
        "currency_symbol": data.get("currency_symbol", "$"),
        "currency_decimals": int(data.get("currency_decimals", "2")),
        "receipt_footer": data.get("receipt_footer", ""),
        "pin_enabled": data.get("pin_enabled", "0") == "1",
        "auth_username": data.get("auth_username", "admin") or "admin",
    }


def update_settings(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise AppError("Datos de configuracion invalidos.")

    updates = {}
    if "business_name" in payload:
        updates["business_name"] = require_text(payload["business_name"], "Nombre del local", 120)
    if "business_phone" in payload:
        updates["business_phone"] = optional_text(payload["business_phone"], "Telefono", 40)
    if "business_address" in payload:
        updates["business_address"] = optional_text(payload["business_address"], "Direccion", 200)
    if "currency_symbol" in payload:
        updates["currency_symbol"] = require_text(payload["currency_symbol"], "Simbolo de moneda", 10)
    if "currency_decimals" in payload:
        try:
            dec = int(payload["currency_decimals"])
            if dec not in (0, 2):
                raise ValueError
            updates["currency_decimals"] = str(dec)
        except (ValueError, TypeError):
            raise AppError("Los decimales de moneda deben ser 0 o 2.")
    if "receipt_footer" in payload:
        updates["receipt_footer"] = optional_text(payload["receipt_footer"], "Pie de recibo", 240)

    if updates:
        with transaction() as conn:
            for key, value in updates.items():
                conn.execute(
                    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                    (key, value),
                )

    return get_settings()


def export_database_backup() -> bytes:
    return create_backup_bytes()
