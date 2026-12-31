"""Servicio de facturacion / notas de venta con soporte para importacion XML del SRI."""

from decimal import Decimal
import sqlite3

from server.db.database import read_conn, transaction
from server.utils.validation import (
    ALLOWED_CATEGORIES,
    ALLOWED_PAYMENT_METHODS,
    AppError,
    now_iso,
    optional_text,
    require_int_id,
    require_positive_number,
    require_text,
    round_money,
    to_decimal,
    validate_date,
)
from server.utils.xml_invoice_parser import parse_sri_invoice_xml


def _invoice_status(total: float, paid: float, voided: int) -> str:
    if voided:
        return "Anulada"
    bal = round_money(total - paid)
    if bal <= 0:
        return "Pagada"
    if paid > 0:
        return "Parcial"
    return "Pendiente"


def _next_invoice_number(conn) -> str:
    row = conn.execute("SELECT MAX(id) AS max_id FROM invoices").fetchone()
    next_num = (row["max_id"] or 0) + 1
    return f"FAC-{next_num:04d}"


def _normalize_name(text: str) -> str:
    return " ".join((text or "").strip().lower().split())


def parse_xml_invoice(xml_text: str) -> dict:
    """Parsea un XML del SRI, detecta duplicados y busca coincidencias de cliente y productos."""
    parsed = parse_sri_invoice_xml(xml_text)

    with read_conn() as conn:
        # 1. Verificar duplicado por claveAcceso o numero de factura
        duplicate = None
        if parsed["access_key"]:
            row = conn.execute(
                """
                SELECT i.id, i.invoice_number, i.date, i.total, c.name AS customer_name
                FROM invoices i
                JOIN customers c ON c.id = i.customer_id
                WHERE i.access_key = ? AND i.voided = 0
                LIMIT 1
                """,
                (parsed["access_key"],),
            ).fetchone()
            if row:
                duplicate = dict(row)

        if not duplicate and parsed["invoice_number"]:
            row = conn.execute(
                """
                SELECT i.id, i.invoice_number, i.date, i.total, c.name AS customer_name
                FROM invoices i
                JOIN customers c ON c.id = i.customer_id
                WHERE i.invoice_number = ? AND i.voided = 0
                LIMIT 1
                """,
                (parsed["invoice_number"],),
            ).fetchone()
            if row:
                duplicate = dict(row)

        # 2. Buscar cliente existente por Cedula/RUC primero, luego por nombre normalizado
        matched_customer = None
        buyer_ident = (parsed["customer"]["identification"] or "").strip()
        buyer_norm_name = _normalize_name(parsed["customer"]["name"])

        if buyer_ident:
            crow = conn.execute(
                "SELECT id, name, identification, phone, address FROM customers WHERE active = 1 AND identification = ? LIMIT 1",
                (buyer_ident,),
            ).fetchone()
            if crow:
                matched_customer = dict(crow)

        if not matched_customer and buyer_norm_name:
            all_custs = conn.execute(
                "SELECT id, name, identification, phone, address FROM customers WHERE active = 1"
            ).fetchall()
            for crow in all_custs:
                if _normalize_name(crow["name"]) == buyer_norm_name:
                    matched_customer = dict(crow)
                    break

        # 3. Emparejar productos existentes por nombre normalizado (evita colision de codigos repetidos)
        prod_rows = conn.execute(
            "SELECT id, code, name, category, unit, price FROM products WHERE active = 1"
        ).fetchall()
        prod_by_name = {_normalize_name(p["name"]): dict(p) for p in prod_rows}

    enriched_items = []
    new_products_count = 0
    for it in parsed["items"]:
        matched_prod = prod_by_name.get(_normalize_name(it["description"]))
        if matched_prod:
            it["product_id"] = matched_prod["id"]
            it["unit"] = matched_prod["unit"] or it["unit"]
            it["category"] = matched_prod["category"] or it["category"]
            it["is_new_product"] = False
        else:
            it["product_id"] = None
            it["is_new_product"] = True
            new_products_count += 1
        enriched_items.append(it)

    parsed["items"] = enriched_items
    parsed["duplicate_invoice"] = duplicate
    parsed["matched_customer"] = matched_customer
    parsed["is_new_customer"] = matched_customer is None
    parsed["new_products_count"] = new_products_count
    return parsed


def list_invoices(search: str = "", status: str = "all", customer_id: int | None = None) -> list[dict]:
    clauses = []
    params = []

    if customer_id is not None:
        clauses.append("i.customer_id = ?")
        params.append(require_int_id(customer_id, "cliente"))

    if search and search.strip():
        q = f"%{search.strip()}%"
        clauses.append("(i.invoice_number LIKE ? OR c.name LIKE ? OR c.identification LIKE ? OR i.notes LIKE ?)")
        params.extend([q, q, q, q])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = f"""
        SELECT
            i.id, i.invoice_number, i.access_key, i.customer_id, c.name AS customer_name,
            c.identification AS customer_identification, c.phone AS customer_phone,
            i.date, i.total, i.notes, i.voided, i.void_reason, i.created_by, i.created_at,
            COALESCE(a.paid_amount, 0) AS paid_amount,
            COALESCE(ic.item_count, 0) AS item_count
        FROM invoices i
        JOIN customers c ON c.id = i.customer_id
        LEFT JOIN (
            SELECT invoice_id, SUM(amount) AS paid_amount
            FROM payment_allocations
            GROUP BY invoice_id
        ) a ON a.invoice_id = i.id
        LEFT JOIN (
            SELECT invoice_id, COUNT(*) AS item_count
            FROM invoice_items
            GROUP BY invoice_id
        ) ic ON ic.invoice_id = i.id
        {where_sql}
        ORDER BY i.date DESC, i.id DESC
    """
    with read_conn() as conn:
        rows = conn.execute(sql, params).fetchall()

    results = []
    for r in rows:
        inv = dict(r)
        inv["total"] = round_money(inv["total"])
        inv["paid_amount"] = round_money(inv["paid_amount"])
        inv["balance"] = 0.0 if inv["voided"] else round_money(inv["total"] - inv["paid_amount"])
        inv["status"] = _invoice_status(inv["total"], inv["paid_amount"], inv["voided"])

        if status == "pending" and inv["status"] not in ("Pendiente", "Parcial"):
            continue
        if status == "paid" and inv["status"] != "Pagada":
            continue
        if status == "voided" and not inv["voided"]:
            continue
        results.append(inv)
    return results


def get_invoice(invoice_id: int) -> dict:
    iid = require_int_id(invoice_id, "factura")
    with read_conn() as conn:
        row = conn.execute(
            """
            SELECT
                i.id, i.invoice_number, i.access_key, i.customer_id, c.name AS customer_name,
                c.identification AS customer_identification, c.phone AS customer_phone,
                c.address AS customer_address, i.date, i.total, i.notes, i.voided,
                i.void_reason, i.created_by, i.created_at,
                COALESCE(SUM(pa.amount), 0) AS paid_amount
            FROM invoices i
            JOIN customers c ON c.id = i.customer_id
            LEFT JOIN payment_allocations pa ON pa.invoice_id = i.id
            WHERE i.id = ?
            GROUP BY i.id
            """,
            (iid,),
        ).fetchone()
        if not row:
            raise AppError("Factura no encontrada.", status_code=404, code="NOT_FOUND")

        items = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, invoice_id, product_id, description, unit, quantity, unit_price, subtotal
                FROM invoice_items
                WHERE invoice_id = ?
                ORDER BY id ASC
                """,
                (iid,),
            ).fetchall()
        ]

        payments = [
            dict(r)
            for r in conn.execute(
                """
                SELECT pa.amount AS allocated_amount, p.id AS payment_id, p.date, p.method, p.notes
                FROM payment_allocations pa
                JOIN payments p ON p.id = pa.payment_id
                WHERE pa.invoice_id = ? AND p.voided = 0
                ORDER BY p.date ASC, p.id ASC
                """,
                (iid,),
            ).fetchall()
        ]

    inv = dict(row)
    inv["total"] = round_money(inv["total"])
    inv["paid_amount"] = round_money(inv["paid_amount"])
    inv["balance"] = 0.0 if inv["voided"] else round_money(inv["total"] - inv["paid_amount"])
    inv["status"] = _invoice_status(inv["total"], inv["paid_amount"], inv["voided"])
    inv["items"] = items
    inv["payments"] = payments
    return inv


def create_invoice(payload: dict, created_by: str = "") -> dict:
    """Crea una factura recalculando subtotales/total en servidor; soporta crear cliente y productos nuevos al importar XML."""
    if not isinstance(payload, dict):
        raise AppError("Datos de factura invalidos.")

    raw_customer_id = payload.get("customer_id")
    new_customer = payload.get("new_customer")
    customer_id = None
    if raw_customer_id not in (None, "", 0, "0"):
        customer_id = require_int_id(raw_customer_id, "cliente")
    elif not isinstance(new_customer, dict):
        raise AppError("Selecciona un cliente o proporciona los datos del cliente nuevo.")

    date_str = validate_date(payload.get("date"))
    notes = optional_text(payload.get("notes"), "Notas", 400)
    custom_inv_number = optional_text(payload.get("invoice_number"), "Numero de factura", 40)
    access_key = optional_text(payload.get("access_key"), "Clave de acceso", 80)
    auto_save_products = bool(payload.get("auto_save_products"))
    link_identification = optional_text(payload.get("link_identification"), "Cedula / RUC", 30)

    raw_items = payload.get("items")
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        raise AppError("Agrega al menos un producto a la factura.")
    if len(raw_items) > 150:
        raise AppError("Una factura no puede tener mas de 150 lineas.")

    clean_items = []
    total_dec = Decimal("0.00")

    for idx, raw in enumerate(raw_items, start=1):
        if not isinstance(raw, dict):
            raise AppError(f"La linea #{idx} no tiene un formato valido.")
        desc = require_text(raw.get("description"), f"Producto linea #{idx}", 160)
        code = optional_text(raw.get("code"), "Codigo producto", 40)
        unit = optional_text(raw.get("unit") or "Saco", "Unidad", 40) or "Saco"
        qty = require_positive_number(raw.get("quantity"), f"Cantidad linea #{idx}", allow_zero=False)
        unit_price = require_positive_number(raw.get("unit_price"), f"Precio linea #{idx}", allow_zero=False)

        # Recalculo financiero exacto en servidor (soporta IVA/descuento de XML)
        tax_amt = Decimal("0.00")
        if raw.get("tax_amount") not in (None, "", 0, "0"):
            tax_amt = to_decimal(require_positive_number(raw["tax_amount"], f"Impuesto linea #{idx}", allow_zero=True))
        disc_amt = Decimal("0.00")
        if raw.get("discount") not in (None, "", 0, "0"):
            disc_amt = to_decimal(require_positive_number(raw["discount"], f"Descuento linea #{idx}", allow_zero=True))

        # Si el XML ya trajo subtotal exacto con impuestos y difiere solo por redondeo de precioUnitario, validar tolerancia
        base_calc = to_decimal(Decimal(str(qty)) * Decimal(str(unit_price)))
        if tax_amt > Decimal("0.00") or disc_amt > Decimal("0.00"):
            # En XML del SRI, si viene tax_amount, precioUnitario puede ya ser el efectivo o el base
            if raw.get("subtotal") not in (None, "", 0):
                xml_sub = to_decimal(require_positive_number(raw["subtotal"], f"Subtotal linea #{idx}", allow_zero=False))
                expected_with_tax = to_decimal(base_calc - disc_amt + tax_amt)
                if abs(xml_sub - base_calc) <= Decimal("0.05") or abs(xml_sub - expected_with_tax) <= Decimal("0.05"):
                    subtotal_dec = xml_sub
                else:
                    subtotal_dec = base_calc
            else:
                subtotal_dec = base_calc
        else:
            subtotal_dec = base_calc

        total_dec += subtotal_dec

        product_id = None
        if raw.get("product_id") not in (None, "", 0):
            product_id = require_int_id(raw["product_id"], "producto")

        save_to_catalog = (bool(raw.get("save_to_catalog")) or auto_save_products) and product_id is None
        category = optional_text(raw.get("category") or "Suplementos / Otros", "Categoria", 50) or "Suplementos / Otros"
        if category not in ALLOWED_CATEGORIES:
            category = "Suplementos / Otros"

        clean_items.append({
            "product_id": product_id,
            "code": code,
            "description": desc,
            "unit": unit,
            "quantity": float(Decimal(str(qty))),
            "unit_price": round_money(unit_price),
            "subtotal": float(subtotal_dec),
            "save_to_catalog": save_to_catalog,
            "category": category,
        })

    total = float(total_dec)
    if total <= 0:
        raise AppError("El total de la factura debe ser mayor que cero.")

    raw_initial = payload.get("initial_payment", 0)
    initial_payment = 0.0
    if raw_initial not in (None, "", 0, "0"):
        initial_payment = round_money(
            require_positive_number(raw_initial, "Abono inicial", allow_zero=True)
        )
    if initial_payment > total:
        raise AppError("El abono inicial no puede ser mayor al total de la factura.")

    payment_method = optional_text(payload.get("payment_method") or "Efectivo", "Metodo de pago", 30) or "Efectivo"
    if payment_method not in ALLOWED_PAYMENT_METHODS:
        raise AppError("Metodo de pago no permitido.")

    ts = now_iso()

    with transaction() as conn:
        # 1. Bloquear duplicados XML por claveAcceso o numero de factura
        if access_key:
            dup = conn.execute(
                "SELECT invoice_number FROM invoices WHERE access_key = ? AND voided = 0 LIMIT 1",
                (access_key,),
            ).fetchone()
            if dup:
                raise AppError(
                    f"Esta factura XML ya fue importada anteriormente ({dup['invoice_number']})."
                )

        if custom_inv_number:
            dup_num = conn.execute(
                "SELECT id FROM invoices WHERE invoice_number = ? LIMIT 1",
                (custom_inv_number,),
            ).fetchone()
            if dup_num:
                raise AppError(f"Ya existe una factura registrada con el numero {custom_inv_number}.")

        # 2. Resolver o crear cliente dentro de la misma transaccion
        if customer_id is not None:
            cust = conn.execute(
                "SELECT id, identification FROM customers WHERE id = ? AND active = 1",
                (customer_id,),
            ).fetchone()
            if not cust:
                raise AppError("El cliente seleccionado no existe.", status_code=404)
            if link_identification and not cust["identification"]:
                conn.execute(
                    "UPDATE customers SET identification = ?, updated_at = ? WHERE id = ?",
                    (link_identification, ts, customer_id),
                )
        else:
            cname = require_text(new_customer.get("name"), "Nombre del cliente", 120)
            cident = optional_text(new_customer.get("identification"), "Cedula / RUC", 30)
            cphone = optional_text(new_customer.get("phone"), "Telefono", 40)
            caddr = optional_text(new_customer.get("address"), "Direccion", 200)
            cnotes = optional_text(new_customer.get("notes"), "Notas cliente", 400)

            # Evitar duplicar cliente si ya existe con la misma cedula/RUC
            found_existing = None
            if cident:
                found_existing = conn.execute(
                    "SELECT id FROM customers WHERE active = 1 AND identification = ? LIMIT 1",
                    (cident,),
                ).fetchone()
            if found_existing:
                customer_id = found_existing["id"]
            else:
                ccur = conn.execute(
                    """
                    INSERT INTO customers (name, identification, phone, address, notes, credit_limit, active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)
                    """,
                    (cname, cident, cphone, caddr, cnotes, ts, ts),
                )
                customer_id = ccur.lastrowid

        # Mapa de productos activos por nombre normalizado para no duplicar catalogo
        existing_prods = {
            _normalize_name(r["name"]): r["id"]
            for r in conn.execute("SELECT id, name FROM products WHERE active = 1").fetchall()
        }

        invoice_number = custom_inv_number or _next_invoice_number(conn)
        try:
            cur = conn.execute(
                """
                INSERT INTO invoices (invoice_number, access_key, customer_id, date, total, notes, voided, created_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
                """,
                (invoice_number, access_key, customer_id, date_str, total, notes, created_by, ts),
            )
        except sqlite3.IntegrityError:
            raise AppError(f"Ya existe una factura registrada con el numero {invoice_number}.")
        invoice_id = cur.lastrowid

        for item in clean_items:
            pid = item["product_id"]
            norm_desc = _normalize_name(item["description"])
            if pid is not None:
                exists = conn.execute("SELECT id FROM products WHERE id = ?", (pid,)).fetchone()
                if not exists:
                    pid = None
            elif norm_desc in existing_prods:
                pid = existing_prods[norm_desc]
            elif item["save_to_catalog"]:
                pcur = conn.execute(
                    """
                    INSERT INTO products (code, name, category, unit, price, active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
                    """,
                    (item["code"], item["description"], item["category"], item["unit"], item["unit_price"], ts, ts),
                )
                pid = pcur.lastrowid
                existing_prods[norm_desc] = pid

            conn.execute(
                """
                INSERT INTO invoice_items (invoice_id, product_id, description, unit, quantity, unit_price, subtotal)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    invoice_id,
                    pid,
                    item["description"],
                    item["unit"],
                    item["quantity"],
                    item["unit_price"],
                    item["subtotal"],
                ),
            )

        if initial_payment > 0:
            note_text = "Pago de contado en factura" if initial_payment == total else "Abono inicial en factura"
            pcur = conn.execute(
                """
                INSERT INTO payments (customer_id, date, amount, method, mode, notes, voided, created_by, created_at)
                VALUES (?, ?, ?, ?, 'specific', ?, 0, ?, ?)
                """,
                (customer_id, date_str, initial_payment, payment_method, note_text, created_by, ts),
            )
            payment_id = pcur.lastrowid
            conn.execute(
                """
                INSERT INTO payment_allocations (payment_id, invoice_id, amount)
                VALUES (?, ?, ?)
                """,
                (payment_id, invoice_id, initial_payment),
            )

    return get_invoice(invoice_id)


def void_invoice(invoice_id: int, reason: str = "") -> dict:
    """Anula una factura si no tiene abonos activos aplicados (evita descuadres en cartera)."""
    iid = require_int_id(invoice_id, "factura")
    clean_reason = optional_text(reason, "Motivo de anulacion", 240) or "Anulada por el usuario"

    with transaction() as conn:
        row = conn.execute(
            """
            SELECT i.id, i.voided, COALESCE(SUM(pa.amount), 0) AS paid_amount
            FROM invoices i
            LEFT JOIN payment_allocations pa ON pa.invoice_id = i.id
            WHERE i.id = ?
            GROUP BY i.id
            """,
            (iid,),
        ).fetchone()
        if not row:
            raise AppError("Factura no encontrada.", status_code=404)
        if row["voided"]:
            raise AppError("Esta factura ya se encuentra anulada.")
        if round_money(row["paid_amount"]) > 0:
            raise AppError(
                "Esta factura tiene abonos aplicados. Para mantener la cartera cuadrada, anula primero el abono asociado."
            )

        conn.execute(
            "UPDATE invoices SET voided = 1, void_reason = ? WHERE id = ?",
            (clean_reason, iid),
        )

    return get_invoice(iid)


def delete_invoice(invoice_id: int) -> dict:
    """Elimina permanentemente una factura (solo Desarrollador) ajustando abonos ligados para mantener saldo cuadrado."""
    iid = require_int_id(invoice_id, "factura")

    with transaction() as conn:
        inv = conn.execute("SELECT id, invoice_number FROM invoices WHERE id = ?", (iid,)).fetchone()
        if not inv:
            raise AppError("Factura no encontrada.", status_code=404, code="NOT_FOUND")

        # Revisar abonos asignados a esta factura para evitar saldos descuadrados
        alloc_rows = conn.execute(
            "SELECT payment_id, amount FROM payment_allocations WHERE invoice_id = ?",
            (iid,),
        ).fetchall()

        affected_payment_ids = {r["payment_id"] for r in alloc_rows}

        # Borrar asignaciones e items de esta factura y luego la factura
        conn.execute("DELETE FROM payment_allocations WHERE invoice_id = ?", (iid,))
        conn.execute("DELETE FROM invoice_items WHERE invoice_id = ?", (iid,))
        conn.execute("DELETE FROM invoices WHERE id = ?", (iid,))

        # Reajustar o eliminar los abonos afectados para que total_paid == suma de asignaciones activas
        for pid in affected_payment_ids:
            rem_row = conn.execute(
                "SELECT COALESCE(SUM(amount), 0) AS rem FROM payment_allocations WHERE payment_id = ?",
                (pid,),
            ).fetchone()
            remaining_amt = round_money(rem_row["rem"])
            if remaining_amt <= 0:
                conn.execute("DELETE FROM payments WHERE id = ?", (pid,))
            else:
                conn.execute("UPDATE payments SET amount = ? WHERE id = ?", (remaining_amt, pid))

    return {"id": iid, "invoice_number": inv["invoice_number"], "deleted": True}
