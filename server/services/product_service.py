"""Servicio de gestion del catalogo de productos."""

from server.db.database import read_conn, transaction
from server.utils.validation import (
    ALLOWED_CATEGORIES,
    AppError,
    now_iso,
    optional_text,
    require_int_id,
    require_positive_number,
    require_text,
    round_money,
)


def list_products(search: str = "", category: str = "", include_inactive: bool = False) -> list[dict]:
    clauses = []
    params = []

    if not include_inactive:
        clauses.append("active = 1")
    if search and search.strip():
        q = f"%{search.strip()}%"
        clauses.append("(name LIKE ? OR code LIKE ? OR unit LIKE ? OR category LIKE ?)")
        params.extend([q, q, q, q])
    if category and category.strip() and category.strip() != "Todas":
        clauses.append("category = ?")
        params.append(category.strip())

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = f"""
        SELECT id, code, name, category, unit, price, active, created_at, updated_at
        FROM products
        {where_sql}
        ORDER BY name COLLATE NOCASE ASC
    """
    with read_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [dict(r) for r in rows]


def get_product(product_id: int) -> dict:
    pid = require_int_id(product_id, "producto")
    with read_conn() as conn:
        row = conn.execute(
            "SELECT id, code, name, category, unit, price, active, created_at, updated_at FROM products WHERE id = ?",
            (pid,),
        ).fetchone()
    if not row:
        raise AppError("Producto no encontrado.", status_code=404, code="NOT_FOUND")
    return dict(row)


def create_product(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise AppError("Datos de producto invalidos.")

    code = optional_text(payload.get("code"), "Codigo", 40)
    name = require_text(payload.get("name"), "Nombre del producto", 140)
    category = optional_text(payload.get("category") or "Ganado / Vacunos", "Categoria", 50) or "Ganado / Vacunos"
    if category not in ALLOWED_CATEGORIES:
        category = "Suplementos / Otros"
    unit = require_text(payload.get("unit") or "Saco", "Presentacion / Unidad", 40)
    price = round_money(require_positive_number(payload.get("price", 0), "Precio", allow_zero=True))
    ts = now_iso()

    with transaction() as conn:
        cur = conn.execute(
            """
            INSERT INTO products (code, name, category, unit, price, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (code, name, category, unit, price, ts, ts),
        )
        new_id = cur.lastrowid

    return get_product(new_id)


def update_product(product_id: int, payload: dict) -> dict:
    pid = require_int_id(product_id, "producto")
    if not isinstance(payload, dict):
        raise AppError("Datos de producto invalidos.")

    existing = get_product(pid)
    code = optional_text(payload.get("code", existing.get("code", "")), "Codigo", 40)
    name = require_text(payload.get("name", existing["name"]), "Nombre del producto", 140)
    category = optional_text(payload.get("category", existing["category"]), "Categoria", 50) or "Ganado / Vacunos"
    if category not in ALLOWED_CATEGORIES:
        category = "Suplementos / Otros"
    unit = require_text(payload.get("unit", existing["unit"]), "Presentacion / Unidad", 40)
    price = round_money(
        require_positive_number(payload.get("price", existing["price"]), "Precio", allow_zero=True)
    )
    active = 1 if payload.get("active", bool(existing["active"])) else 0
    ts = now_iso()

    with transaction() as conn:
        conn.execute(
            """
            UPDATE products
            SET code = ?, name = ?, category = ?, unit = ?, price = ?, active = ?, updated_at = ?
            WHERE id = ?
            """,
            (code, name, category, unit, price, active, ts, pid),
        )

    return get_product(pid)


def delete_product(product_id: int) -> dict:
    pid = require_int_id(product_id, "producto")
    get_product(pid)
    with transaction() as conn:
        used = conn.execute(
            "SELECT COUNT(*) AS cnt FROM invoice_items WHERE product_id = ?",
            (pid,),
        ).fetchone()["cnt"]
        if used > 0:
            conn.execute(
                "UPDATE products SET active = 0, updated_at = ? WHERE id = ?",
                (now_iso(), pid),
            )
            return {"id": pid, "archived": True, "deleted": False}
        conn.execute("DELETE FROM products WHERE id = ?", (pid,))
    return {"id": pid, "archived": False, "deleted": True}
