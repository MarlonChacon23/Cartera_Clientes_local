"""Servicio de indicadores, series graficas de 7 dias y resumen general del Dashboard."""

from datetime import datetime, timedelta

from server.db.database import read_conn
from server.services.customer_service import list_customers
from server.utils.validation import round_money, today_iso

DAY_LABELS_ES = ["Lun", "Mar", "Mie", "Jue", "Vie", "Sab", "Dom"]


def get_dashboard_summary() -> dict:
    today_dt = datetime.now().date()
    today = today_dt.strftime("%Y-%m-%d")
    month_prefix = today[:7]  # YYYY-MM

    customers = list_customers()
    total_receivable = round_money(sum(c["balance"] for c in customers if c["balance"] > 0))
    total_billed_all = round_money(sum(c["total_billed"] for c in customers))
    total_paid_all = round_money(sum(c["total_paid"] for c in customers))
    customers_with_debt = sum(1 for c in customers if c["balance"] > 0)
    customers_over_limit = sum(1 for c in customers if c["over_limit"])
    total_customers = len(customers)
    open_invoices_count = sum(c["pending_invoices_count"] for c in customers)

    top_debtors = [c for c in customers if c["balance"] > 0][:6]

    # Ultimos 7 dias (de hace 6 dias hasta hoy)
    last_7_dates = [today_dt - timedelta(days=offset) for offset in range(6, -1, -1)]
    start_7_str = last_7_dates[0].strftime("%Y-%m-%d")

    with read_conn() as conn:
        billed_today = conn.execute(
            "SELECT COALESCE(SUM(total), 0) AS s FROM invoices WHERE voided = 0 AND date = ?",
            (today,),
        ).fetchone()["s"]
        paid_today = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE voided = 0 AND date = ?",
            (today,),
        ).fetchone()["s"]
        billed_month = conn.execute(
            "SELECT COALESCE(SUM(total), 0) AS s FROM invoices WHERE voided = 0 AND substr(date, 1, 7) = ?",
            (month_prefix,),
        ).fetchone()["s"]
        paid_month = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE voided = 0 AND substr(date, 1, 7) = ?",
            (month_prefix,),
        ).fetchone()["s"]

        products_count = conn.execute(
            "SELECT COUNT(*) AS c FROM products WHERE active = 1"
        ).fetchone()["c"]

        # Serie 7 dias: facturado por fecha
        inv_7_rows = conn.execute(
            """
            SELECT date, COALESCE(SUM(total), 0) AS total
            FROM invoices
            WHERE voided = 0 AND date >= ? AND date <= ?
            GROUP BY date
            """,
            (start_7_str, today),
        ).fetchall()
        inv_7_map = {r["date"]: round_money(r["total"]) for r in inv_7_rows}

        # Serie 7 dias: cobrado por fecha
        pay_7_rows = conn.execute(
            """
            SELECT date, COALESCE(SUM(amount), 0) AS total
            FROM payments
            WHERE voided = 0 AND date >= ? AND date <= ?
            GROUP BY date
            """,
            (start_7_str, today),
        ).fetchall()
        pay_7_map = {r["date"]: round_money(r["total"]) for r in pay_7_rows}

        # Desglose de facturas activas por estado (Pagada, Parcial, Pendiente)
        inv_status_rows = conn.execute(
            """
            SELECT i.total, COALESCE(SUM(pa.amount), 0) AS paid
            FROM invoices i
            LEFT JOIN payment_allocations pa ON pa.invoice_id = i.id
            WHERE i.voided = 0
            GROUP BY i.id
            """
        ).fetchall()

        recent_invoices = conn.execute(
            """
            SELECT i.id, i.invoice_number, i.date, i.total, i.created_at,
                   c.id AS customer_id, c.name AS customer_name
            FROM invoices i
            JOIN customers c ON c.id = i.customer_id
            WHERE i.voided = 0
            ORDER BY i.date DESC, i.id DESC
            LIMIT 8
            """
        ).fetchall()

        recent_payments = conn.execute(
            """
            SELECT p.id, p.date, p.amount, p.method, p.created_at,
                   c.id AS customer_id, c.name AS customer_name
            FROM payments p
            JOIN customers c ON c.id = p.customer_id
            WHERE p.voided = 0
            ORDER BY p.date DESC, p.id DESC
            LIMIT 8
            """
        ).fetchall()

    # Construccion del desglose de facturas
    status_breakdown = {
        "paid": {"count": 0, "amount": 0.0},
        "partial": {"count": 0, "amount": 0.0, "balance": 0.0},
        "pending": {"count": 0, "amount": 0.0},
        "total_invoices": len(inv_status_rows),
    }
    for r in inv_status_rows:
        tot = round_money(r["total"])
        paid = round_money(r["paid"])
        bal = round_money(tot - paid)
        if bal <= 0:
            status_breakdown["paid"]["count"] += 1
            status_breakdown["paid"]["amount"] = round_money(status_breakdown["paid"]["amount"] + tot)
        elif paid > 0:
            status_breakdown["partial"]["count"] += 1
            status_breakdown["partial"]["amount"] = round_money(status_breakdown["partial"]["amount"] + tot)
            status_breakdown["partial"]["balance"] = round_money(status_breakdown["partial"]["balance"] + bal)
        else:
            status_breakdown["pending"]["count"] += 1
            status_breakdown["pending"]["amount"] = round_money(status_breakdown["pending"]["amount"] + tot)

    # Construccion de serie diaria de 7 dias
    daily_series = []
    for d in last_7_dates:
        d_str = d.strftime("%Y-%m-%d")
        daily_series.append({
            "date": d_str,
            "label": DAY_LABELS_ES[d.weekday()],
            "day_num": d.day,
            "billed": inv_7_map.get(d_str, 0.0),
            "paid": pay_7_map.get(d_str, 0.0),
        })

    activity = []
    for r in recent_invoices:
        activity.append({
            "type": "invoice",
            "id": r["id"],
            "customer_id": r["customer_id"],
            "customer_name": r["customer_name"],
            "reference": r["invoice_number"],
            "date": r["date"],
            "created_at": r["created_at"],
            "amount": round_money(r["total"]),
            "label": f"Nueva factura {r['invoice_number']}",
        })
    for r in recent_payments:
        activity.append({
            "type": "payment",
            "id": r["id"],
            "customer_id": r["customer_id"],
            "customer_name": r["customer_name"],
            "reference": f"ABO-{r['id']:04d}",
            "date": r["date"],
            "created_at": r["created_at"],
            "amount": round_money(r["amount"]),
            "label": f"Abono en {r['method']}",
        })

    activity.sort(key=lambda x: (x["date"], x["created_at"]), reverse=True)

    recovery_rate = round((total_paid_all / total_billed_all) * 100, 1) if total_billed_all > 0 else 100.0

    return {
        "kpis": {
            "total_receivable": total_receivable,
            "total_billed_all": total_billed_all,
            "total_paid_all": total_paid_all,
            "recovery_rate": recovery_rate,
            "customers_with_debt": customers_with_debt,
            "customers_over_limit": customers_over_limit,
            "total_customers": total_customers,
            "products_count": products_count,
            "open_invoices_count": open_invoices_count,
            "billed_today": round_money(billed_today),
            "paid_today": round_money(paid_today),
            "billed_month": round_money(billed_month),
            "paid_month": round_money(paid_month),
        },
        "charts": {
            "daily_7d": daily_series,
            "invoice_status": status_breakdown,
        },
        "top_debtors": top_debtors,
        "recent_activity": activity[:10],
    }
