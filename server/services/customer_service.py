"""Servicio de gestion de clientes, saldos en cartera y estado de cuenta."""

from server.db.database import read_conn, transaction
from server.utils.validation import (
    AppError,
    now_iso,
    optional_text,
    require_int_id,
    require_positive_number,
    require_text,
    round_money,
)


def _compute_invoice_status(total: float, paid: float, voided: int) -> str:
    if voided:
        return "Anulada"
    balance = round_money(total - paid)
    if balance <= 0:
        return "Pagada"
    if paid > 0:
        return "Parcial"
    return "Pendiente"


def list_customers(search: str = "", filter_status: str = "all") -> list[dict]:
    """Lista clientes con total facturado, abonado, saldo pendiente y facturas abiertas."""
    params = []
    where_clauses = ["c.active = 1"]

    if search and search.strip():
        q = f"%{search.strip()}%"
        where_clauses.append(
            "(c.name LIKE ? OR c.identification LIKE ? OR c.phone LIKE ? OR c.address LIKE ? OR c.notes LIKE ?)"
        )
        params.extend([q, q, q, q, q])

    sql = f"""
        SELECT
            c.id, c.name, c.identification, c.phone, c.address, c.notes, c.credit_limit, c.created_at,
            COALESCE(inv.total_billed, 0) AS total_billed,
            COALESCE(pay.total_paid, 0) AS total_paid,
            COALESCE(inv.invoice_count, 0) AS invoice_count,
            COALESCE(open_inv.pending_invoices_count, 0) AS pending_invoices_count,
            inv.last_invoice_date,
            pay.last_payment_date
        FROM customers c
        LEFT JOIN (
            SELECT
                customer_id,
                SUM(total) AS total_billed,
                COUNT(*) AS invoice_count,
                MAX(date) AS last_invoice_date
            FROM invoices
            WHERE voided = 0
            GROUP BY customer_id
        ) inv ON inv.customer_id = c.id
        LEFT JOIN (
            SELECT
                customer_id,
                SUM(amount) AS total_paid,
                MAX(date) AS last_payment_date
            FROM payments
            WHERE voided = 0
            GROUP BY customer_id
        ) pay ON pay.customer_id = c.id
        LEFT JOIN (
            SELECT
                i.customer_id,
                COUNT(*) AS pending_invoices_count
            FROM invoices i
            LEFT JOIN (
                SELECT invoice_id, SUM(amount) AS alloc_paid
                FROM payment_allocations
                GROUP BY invoice_id
            ) a ON a.invoice_id = i.id
            WHERE i.voided = 0 AND ROUND(i.total - COALESCE(a.alloc_paid, 0), 2) > 0
            GROUP BY i.customer_id
        ) open_inv ON open_inv.customer_id = c.id
        WHERE {' AND '.join(where_clauses)}
        ORDER BY (COALESCE(inv.total_billed, 0) - COALESCE(pay.total_paid, 0)) DESC, c.name COLLATE NOCASE ASC
    """

    with read_conn() as conn:
        rows = conn.execute(sql, params).fetchall()

    results = []
    for r in rows:
        item = dict(r)
        item["total_billed"] = round_money(item["total_billed"])
        item["total_paid"] = round_money(item["total_paid"])
        item["balance"] = round_money(item["total_billed"] - item["total_paid"])
        item["over_limit"] = bool(item["credit_limit"] > 0 and item["balance"] > item["credit_limit"])

        if filter_status == "debt" and item["balance"] <= 0:
            continue
        if filter_status == "clear" and item["balance"] > 0:
            continue
        results.append(item)

    return results


def get_customer_basic(customer_id: int) -> dict:
    cid = require_int_id(customer_id, "cliente")
    with read_conn() as conn:
        row = conn.execute(
            """
            SELECT id, name, identification, phone, address, notes, credit_limit, active, created_at, updated_at
            FROM customers
            WHERE id = ? AND active = 1
            """,
            (cid,),
        ).fetchone()
    if not row:
        raise AppError("Cliente no encontrado.", status_code=404, code="NOT_FOUND")
    return dict(row)


def get_customer_detail(customer_id: int) -> dict:
    """Retorna ficha completa del cliente: resumen, facturas con items, pagos y extracto cronologico."""
    cid = require_int_id(customer_id, "cliente")
    customer = get_customer_basic(cid)

    with read_conn() as conn:
        inv_rows = conn.execute(
            """
            SELECT
                i.id, i.invoice_number, i.customer_id, i.date, i.total,
                i.notes, i.voided, i.void_reason, i.created_by, i.created_at,
                COALESCE(SUM(pa.amount), 0) AS paid_amount
            FROM invoices i
            LEFT JOIN payment_allocations pa ON pa.invoice_id = i.id
            WHERE i.customer_id = ?
            GROUP BY i.id
            ORDER BY i.date DESC, i.id DESC
            """,
            (cid,),
        ).fetchall()

        inv_ids = [r["id"] for r in inv_rows]
        items_by_invoice: dict[int, list[dict]] = {iid: [] for iid in inv_ids}
        if inv_ids:
            placeholders = ",".join("?" for _ in inv_ids)
            item_rows = conn.execute(
                f"""
                SELECT id, invoice_id, product_id, description, unit, quantity, unit_price, subtotal
                FROM invoice_items
                WHERE invoice_id IN ({placeholders})
                ORDER BY id ASC
                """,
                inv_ids,
            ).fetchall()
            for it in item_rows:
                items_by_invoice[it["invoice_id"]].append(dict(it))

        pay_rows = conn.execute(
            """
            SELECT id, customer_id, date, amount, method, mode, notes, voided, void_reason, created_by, created_at
            FROM payments
            WHERE customer_id = ?
            ORDER BY date DESC, id DESC
            """,
            (cid,),
        ).fetchall()

        pay_ids = [r["id"] for r in pay_rows]
        allocs_by_payment: dict[int, list[dict]] = {pid: [] for pid in pay_ids}
        if pay_ids:
            placeholders = ",".join("?" for _ in pay_ids)
            alloc_rows = conn.execute(
                f"""
                SELECT pa.payment_id, pa.invoice_id, pa.amount, i.invoice_number
                FROM payment_allocations pa
                JOIN invoices i ON i.id = pa.invoice_id
                WHERE pa.payment_id IN ({placeholders})
                ORDER BY i.date ASC, i.id ASC
                """,
                pay_ids,
            ).fetchall()
            for al in alloc_rows:
                allocs_by_payment[al["payment_id"]].append(dict(al))

    invoices = []
    total_billed = 0.0
    pending_invoices_count = 0

    for r in inv_rows:
        inv = dict(r)
        inv["total"] = round_money(inv["total"])
        inv["paid_amount"] = round_money(inv["paid_amount"])
        inv["balance"] = 0.0 if inv["voided"] else round_money(inv["total"] - inv["paid_amount"])
        inv["status"] = _compute_invoice_status(inv["total"], inv["paid_amount"], inv["voided"])
        inv["items"] = items_by_invoice.get(inv["id"], [])
        if not inv["voided"]:
            total_billed = round_money(total_billed + inv["total"])
            if inv["balance"] > 0:
                pending_invoices_count += 1
        invoices.append(inv)

    payments = []
    total_paid = 0.0
    for r in pay_rows:
        pay = dict(r)
        pay["amount"] = round_money(pay["amount"])
        pay["allocations"] = allocs_by_payment.get(pay["id"], [])
        if not pay["voided"]:
            total_paid = round_money(total_paid + pay["amount"])
        payments.append(pay)

    balance = round_money(total_billed - total_paid)

    # Construccion del extracto cronologico con saldo acumulado
    events = []
    for inv in invoices:
        if inv["voided"]:
            continue
        events.append({
            "type": "invoice",
            "id": inv["id"],
            "date": inv["date"],
            "created_at": inv["created_at"],
            "reference": inv["invoice_number"],
            "description": f"Factura {inv['invoice_number']} ({len(inv['items'])} producto(s))",
            "notes": inv["notes"],
            "delta": inv["total"],
            "status": inv["status"],
        })
    for pay in payments:
        if pay["voided"]:
            continue
        applied_refs = ", ".join(a["invoice_number"] for a in pay["allocations"])
        desc = f"Abono ({pay['method']})"
        if applied_refs:
            desc += f" -> {applied_refs}"
        events.append({
            "type": "payment",
            "id": pay["id"],
            "date": pay["date"],
            "created_at": pay["created_at"],
            "reference": f"ABO-{pay['id']:04d}",
            "description": desc,
            "notes": pay["notes"],
            "delta": -pay["amount"],
            "method": pay["method"],
        })

    # Orden ascendente para calcular saldo acumulado, luego invertimos para mostrar lo mas reciente primero
    events.sort(key=lambda e: (e["date"], e["created_at"], 0 if e["type"] == "invoice" else 1))
    running = 0.0
    for ev in events:
        running = round_money(running + ev["delta"])
        ev["running_balance"] = running
    events.reverse()

    customer["summary"] = {
        "total_billed": total_billed,
        "total_paid": total_paid,
        "balance": balance,
        "pending_invoices_count": pending_invoices_count,
        "invoice_count": sum(1 for i in invoices if not i["voided"]),
        "payment_count": sum(1 for p in payments if not p["voided"]),
        "over_limit": bool(customer["credit_limit"] > 0 and balance > customer["credit_limit"]),
    }
    customer["invoices"] = invoices
    customer["payments"] = payments
    customer["ledger"] = events
    return customer


def create_customer(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise AppError("Datos de cliente invalidos.")

    name = require_text(payload.get("name"), "Nombre del cliente", 120)
    identification = optional_text(payload.get("identification"), "Cedula / RUC", 30)
    phone = optional_text(payload.get("phone"), "Telefono / WhatsApp", 40)
    address = optional_text(payload.get("address"), "Direccion", 200)
    notes = optional_text(payload.get("notes"), "Notas", 400)
    credit_limit = round_money(
        require_positive_number(payload.get("credit_limit", 0) or 0, "Limite de credito", allow_zero=True)
    )
    ts = now_iso()

    with transaction() as conn:
        cur = conn.execute(
            """
            INSERT INTO customers (name, identification, phone, address, notes, credit_limit, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (name, identification, phone, address, notes, credit_limit, ts, ts),
        )
        new_id = cur.lastrowid

    return get_customer_basic(new_id)


def update_customer(customer_id: int, payload: dict) -> dict:
    cid = require_int_id(customer_id, "cliente")
    if not isinstance(payload, dict):
        raise AppError("Datos de cliente invalidos.")

    existing = get_customer_basic(cid)
    name = require_text(payload.get("name", existing["name"]), "Nombre del cliente", 120)
    identification = optional_text(
        payload.get("identification", existing.get("identification", "")), "Cedula / RUC", 30
    )
    phone = optional_text(payload.get("phone", existing["phone"]), "Telefono / WhatsApp", 40)
    address = optional_text(payload.get("address", existing["address"]), "Direccion", 200)
    notes = optional_text(payload.get("notes", existing["notes"]), "Notas", 400)
    raw_limit = payload.get("credit_limit", existing["credit_limit"])
    credit_limit = round_money(
        require_positive_number(0 if raw_limit in ("", None) else raw_limit, "Limite de credito", allow_zero=True)
    )
    ts = now_iso()

    with transaction() as conn:
        conn.execute(
            """
            UPDATE customers
            SET name = ?, identification = ?, phone = ?, address = ?, notes = ?, credit_limit = ?, updated_at = ?
            WHERE id = ?
            """,
            (name, identification, phone, address, notes, credit_limit, ts, cid),
        )

    return get_customer_basic(cid)


def delete_customer(customer_id: int) -> dict:
    """Elimina permanentemente un cliente y todo su historial (solo permitido al Desarrollador)."""
    cid = require_int_id(customer_id, "cliente")
    get_customer_basic(cid)

    with transaction() as conn:
        # Eliminar en orden limpio respetando claves foraneas (allocations -> payments -> items -> invoices -> customer)
        conn.execute(
            """
            DELETE FROM payment_allocations
            WHERE payment_id IN (SELECT id FROM payments WHERE customer_id = ?)
               OR invoice_id IN (SELECT id FROM invoices WHERE customer_id = ?)
            """,
            (cid, cid),
        )
        conn.execute("DELETE FROM payments WHERE customer_id = ?", (cid,))
        conn.execute(
            "DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE customer_id = ?)",
            (cid,),
        )
        conn.execute("DELETE FROM invoices WHERE customer_id = ?", (cid,))
        conn.execute("DELETE FROM customers WHERE id = ?", (cid,))
    return {"id": cid, "deleted": True}
