"""Servicio hibrido de pagos y abonos (FIFO a cuenta global o pago a factura especifica)."""

from decimal import Decimal

from server.db.database import read_conn, transaction
from server.utils.validation import (
    ALLOWED_PAYMENT_METHODS,
    ALLOWED_PAYMENT_MODES,
    AppError,
    now_iso,
    optional_text,
    require_int_id,
    require_positive_number,
    round_money,
    to_decimal,
    validate_date,
)


def _get_open_invoices(conn, customer_id: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT
            i.id, i.invoice_number, i.date, i.total,
            COALESCE(SUM(pa.amount), 0) AS paid_amount
        FROM invoices i
        LEFT JOIN payment_allocations pa ON pa.invoice_id = i.id
        WHERE i.customer_id = ? AND i.voided = 0
        GROUP BY i.id
        HAVING ROUND(i.total - COALESCE(SUM(pa.amount), 0), 2) > 0
        ORDER BY i.date ASC, i.id ASC
        """,
        (customer_id,),
    ).fetchall()

    result = []
    for r in rows:
        total_dec = to_decimal(r["total"])
        paid_dec = to_decimal(r["paid_amount"])
        bal_dec = total_dec - paid_dec
        if bal_dec > Decimal("0.00"):
            result.append({
                "id": r["id"],
                "invoice_number": r["invoice_number"],
                "date": r["date"],
                "total": float(total_dec),
                "paid_amount": float(paid_dec),
                "balance_dec": bal_dec,
            })
    return result


def list_payments(customer_id: int | None = None, limit: int = 100) -> list[dict]:
    clauses = []
    params = []
    if customer_id is not None:
        clauses.append("p.customer_id = ?")
        params.append(require_int_id(customer_id, "cliente"))

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    safe_limit = max(1, min(int(limit), 500))
    params.append(safe_limit)

    with read_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT
                p.id, p.customer_id, c.name AS customer_name,
                p.date, p.amount, p.method, p.mode, p.notes,
                p.voided, p.void_reason, p.created_by, p.created_at
            FROM payments p
            JOIN customers c ON c.id = p.customer_id
            {where_sql}
            ORDER BY p.date DESC, p.id DESC
            LIMIT ?
            """,
            params,
        ).fetchall()

        pay_ids = [r["id"] for r in rows]
        alloc_map: dict[int, list[dict]] = {pid: [] for pid in pay_ids}
        if pay_ids:
            placeholders = ",".join("?" for _ in pay_ids)
            arows = conn.execute(
                f"""
                SELECT pa.payment_id, pa.invoice_id, pa.amount, i.invoice_number
                FROM payment_allocations pa
                JOIN invoices i ON i.id = pa.invoice_id
                WHERE pa.payment_id IN ({placeholders})
                ORDER BY i.date ASC, i.id ASC
                """,
                pay_ids,
            ).fetchall()
            for a in arows:
                alloc_map[a["payment_id"]].append(dict(a))

    results = []
    for r in rows:
        item = dict(r)
        item["amount"] = round_money(item["amount"])
        item["allocations"] = alloc_map.get(item["id"], [])
        results.append(item)
    return results


def get_payment(payment_id: int) -> dict:
    pid = require_int_id(payment_id, "abono")
    with read_conn() as conn:
        row = conn.execute(
            """
            SELECT
                p.id, p.customer_id, c.name AS customer_name,
                p.date, p.amount, p.method, p.mode, p.notes,
                p.voided, p.void_reason, p.created_by, p.created_at
            FROM payments p
            JOIN customers c ON c.id = p.customer_id
            WHERE p.id = ?
            """,
            (pid,),
        ).fetchone()
        if not row:
            raise AppError("Abono no encontrado.", status_code=404, code="NOT_FOUND")

        allocs = [
            dict(r)
            for r in conn.execute(
                """
                SELECT pa.invoice_id, pa.amount, i.invoice_number
                FROM payment_allocations pa
                JOIN invoices i ON i.id = pa.invoice_id
                WHERE pa.payment_id = ?
                ORDER BY i.date ASC, i.id ASC
                """,
                (pid,),
            ).fetchall()
        ]
    item = dict(row)
    item["amount"] = round_money(item["amount"])
    item["allocations"] = allocs
    return item


def create_payment(payload: dict, created_by: str = "") -> dict:
    """Registra un abono en modo FIFO (facturas mas antiguas primero) o a una factura especifica."""
    if not isinstance(payload, dict):
        raise AppError("Datos de abono invalidos.")

    customer_id = require_int_id(payload.get("customer_id"), "cliente")
    amount_dec = to_decimal(require_positive_number(payload.get("amount"), "Monto del abono", allow_zero=False))
    date_str = validate_date(payload.get("date"))
    method = optional_text(payload.get("method") or "Efectivo", "Metodo de pago", 30) or "Efectivo"
    mode = (payload.get("mode") or "fifo").strip().lower()
    notes = optional_text(payload.get("notes"), "Nota", 300)

    if method not in ALLOWED_PAYMENT_METHODS:
        raise AppError("Metodo de pago no valido.")
    if mode not in ALLOWED_PAYMENT_MODES:
        raise AppError("Modo de aplicacion de pago no valido.")

    ts = now_iso()

    with transaction() as conn:
        cust = conn.execute(
            "SELECT id FROM customers WHERE id = ? AND active = 1", (customer_id,)
        ).fetchone()
        if not cust:
            raise AppError("Cliente no encontrado.", status_code=404)

        open_invoices = _get_open_invoices(conn, customer_id)
        if not open_invoices:
            raise AppError("Este cliente no tiene saldo pendiente por pagar.")

        allocations: list[tuple[int, Decimal]] = []

        if mode == "specific":
            invoice_id = require_int_id(payload.get("invoice_id"), "factura")
            target = next((inv for inv in open_invoices if inv["id"] == invoice_id), None)
            if not target:
                raise AppError("La factura seleccionada no pertenece a este cliente o ya esta pagada.")
            if amount_dec > target["balance_dec"]:
                raise AppError(
                    f"El monto ({amount_dec:.2f}) supera el saldo pendiente de la factura "
                    f"{target['invoice_number']} ({target['balance_dec']:.2f})."
                )
            allocations.append((invoice_id, amount_dec))
        else:
            total_open_dec = sum((inv["balance_dec"] for inv in open_invoices), Decimal("0.00"))
            if amount_dec > total_open_dec:
                raise AppError(
                    f"El monto ({amount_dec:.2f}) supera el saldo total pendiente del cliente ({total_open_dec:.2f})."
                )
            remaining = amount_dec
            for inv in open_invoices:
                if remaining <= Decimal("0.00"):
                    break
                applied = min(remaining, inv["balance_dec"])
                allocations.append((inv["id"], applied))
                remaining -= applied

        cur = conn.execute(
            """
            INSERT INTO payments (customer_id, date, amount, method, mode, notes, voided, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
            """,
            (customer_id, date_str, float(amount_dec), method, mode, notes, created_by, ts),
        )
        payment_id = cur.lastrowid

        for inv_id, applied_dec in allocations:
            conn.execute(
                """
                INSERT INTO payment_allocations (payment_id, invoice_id, amount)
                VALUES (?, ?, ?)
                """,
                (payment_id, inv_id, float(applied_dec)),
            )

    return get_payment(payment_id)


def void_payment(payment_id: int, reason: str = "") -> dict:
    """Anula un abono y revierte sus asignaciones para recalcular el estado de cada factura."""
    pid = require_int_id(payment_id, "abono")
    clean_reason = optional_text(reason, "Motivo de anulacion", 240) or "Anulado por el usuario"

    with transaction() as conn:
        row = conn.execute("SELECT id, voided FROM payments WHERE id = ?", (pid,)).fetchone()
        if not row:
            raise AppError("Abono no encontrado.", status_code=404)
        if row["voided"]:
            raise AppError("Este abono ya fue anulado.")

        conn.execute("DELETE FROM payment_allocations WHERE payment_id = ?", (pid,))
        conn.execute(
            "UPDATE payments SET voided = 1, void_reason = ? WHERE id = ?",
            (clean_reason, pid),
        )

    return get_payment(pid)
