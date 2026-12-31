"""
Parser seguro de facturas electronicas XML del SRI (Ecuador).
- Soporta XML envuelto en <autorizacion><comprobante><![CDATA[...]]></comprobante></autorizacion>
  y tambien <factura> directo sin envoltura.
- Proteccion estricta contra ataques XXE y DTD / Billion Laughs (bloquea <!DOCTYPE y <!ENTITY).
"""

from datetime import datetime
from decimal import Decimal
import re
import xml.etree.ElementTree as ET

from server.utils.validation import AppError, round_money, to_decimal

MAX_XML_CHARS = 600_000  # ~600 KB maximo para un XML de factura


def _strip_ns(tag: str) -> str:
    if "}" in tag:
        return tag.split("}", 1)[1]
    return tag


def _find_child(elem: ET.Element | None, tag_name: str) -> ET.Element | None:
    if elem is None:
        return None
    for child in elem:
        if _strip_ns(child.tag) == tag_name:
            return child
    return None


def _child_text(elem: ET.Element | None, tag_name: str, default: str = "") -> str:
    found = _find_child(elem, tag_name)
    if found is None or found.text is None:
        return default
    return found.text.strip()


def _parse_sri_date(raw_date: str) -> str:
    cleaned = (raw_date or "").strip()
    if re.fullmatch(r"\d{2}/\d{2}/\d{4}", cleaned):
        try:
            dt = datetime.strptime(cleaned, "%d/%m/%Y")
            return dt.strftime("%Y-%m-%d")
        except ValueError:
            pass
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", cleaned):
        return cleaned
    return datetime.now().strftime("%Y-%m-%d")


def _infer_category(description: str) -> str:
    up = (description or "").upper()
    if any(k in up for k in ("VACUNO", "TERNERA", "LECHE", "GANADO", "TORO", "VACA")):
        return "Ganado / Vacunos"
    if any(k in up for k in ("CERDO", "PORCINO", "LECHON", "MARRANO")):
        return "Cerdos"
    if any(k in up for k in ("BROILER", "POLLO", "PONEDORA", "AVE", "GALLINA")):
        return "Aves / Pollos"
    if any(k in up for k in ("MAIZ", "SOYA", "ARROZ", "CASCARILLA", "AFRECHO", "POLVILLO", "TRIGO")):
        return "Granos / Maiz"
    if any(k in up for k in ("PERRO", "GATO", "CACHORRO", "DOG", "CAT", "MASCOTA")):
        return "Perros / Gatos"
    return "Suplementos / Otros"


def _infer_unit(description: str) -> str:
    up = (description or "").upper()
    if any(k in up for k in ("KG", "PELET", "BULTO", "SACO", "MAIZ", "SOYA", "ARROZ", "CERDO", "VACUNO", "BROILER")):
        return "Saco"
    if "LB" in up or "LIBRA" in up:
        return "Lb"
    return "Unidad"


def _safe_parse_xml(xml_text: str) -> ET.Element:
    if not isinstance(xml_text, str) or not xml_text.strip():
        raise AppError("El archivo XML esta vacio.")
    if len(xml_text) > MAX_XML_CHARS:
        raise AppError("El archivo XML es demasiado grande (maximo 600 KB).")

    # Bloqueo preventivo contra DTD / XXE / Billion Laughs
    if re.search(r"<!\s*(DOCTYPE|ENTITY)\b", xml_text, flags=re.IGNORECASE):
        raise AppError("El archivo XML contiene declaraciones DTD/ENTITY no permitidas por seguridad.")

    cleaned = xml_text.lstrip("\ufeff \t\r\n")
    try:
        return ET.fromstring(cleaned)
    except ET.ParseError:
        raise AppError("El archivo seleccionado no es un XML valido.")


def parse_sri_invoice_xml(xml_text: str) -> dict:
    """Extrae los datos estructurados de una factura electronica XML del SRI."""
    root = _safe_parse_xml(xml_text)
    root_tag = _strip_ns(root.tag)

    auth_status = ""
    auth_number = ""
    factura_root = None

    if root_tag == "autorizacion":
        auth_status = _child_text(root, "estado")
        auth_number = _child_text(root, "numeroAutorizacion")
        comp_text = _child_text(root, "comprobante")
        if not comp_text:
            raise AppError("El XML de autorizacion no contiene el comprobante de factura.")
        factura_root = _safe_parse_xml(comp_text)
    elif root_tag == "factura":
        factura_root = root
    else:
        raise AppError("El XML no corresponde a una factura electronica valida del SRI.")

    if _strip_ns(factura_root.tag) != "factura":
        raise AppError("El comprobante contenido en el XML no es una factura (puede ser nota de credito o retencion).")

    info_trib = _find_child(factura_root, "infoTributaria")
    info_fac = _find_child(factura_root, "infoFactura")
    detalles_el = _find_child(factura_root, "detalles")
    info_adic_el = _find_child(factura_root, "infoAdicional")

    if info_trib is None or info_fac is None or detalles_el is None:
        raise AppError("La factura XML esta incompleta (faltan secciones infoTributaria, infoFactura o detalles).")

    estab = _child_text(info_trib, "estab").zfill(3) if _child_text(info_trib, "estab") else ""
    pto_emi = _child_text(info_trib, "ptoEmi").zfill(3) if _child_text(info_trib, "ptoEmi") else ""
    secuencial = _child_text(info_trib, "secuencial").zfill(9) if _child_text(info_trib, "secuencial") else ""
    invoice_number = f"{estab}-{pto_emi}-{secuencial}" if (estab and pto_emi and secuencial) else ""

    access_key = _child_text(info_trib, "claveAcceso") or auth_number
    issuer_name = _child_text(info_trib, "nombreComercial") or _child_text(info_trib, "razonSocial")

    date_iso = _parse_sri_date(_child_text(info_fac, "fechaEmision"))
    buyer_name = " ".join(_child_text(info_fac, "razonSocialComprador").split())
    buyer_id = _child_text(info_fac, "identificacionComprador")
    buyer_address = " ".join(_child_text(info_fac, "direccionComprador").split())
    xml_total = round_money(_child_text(info_fac, "importeTotal", "0"))
    xml_discount = round_money(_child_text(info_fac, "totalDescuento", "0"))

    # Extraer telefono, correo o direccion extra desde infoAdicional si vienen
    buyer_phone = ""
    buyer_email = ""
    extra_notes = []
    if info_adic_el is not None:
        for campo in info_adic_el:
            if _strip_ns(campo.tag) != "campoAdicional":
                continue
            cname = (campo.attrib.get("nombre") or "").strip().lower()
            cval = (campo.text or "").strip()
            if not cval:
                continue
            if any(k in cname for k in ("telefono", "teléfono", "celular", "whatsapp", "movil")):
                if not buyer_phone:
                    buyer_phone = cval
            elif "email" in cname or "correo" in cname:
                if not buyer_email:
                    buyer_email = cval
            elif ("direccion" in cname or "dirección" in cname) and not buyer_address:
                buyer_address = cval

    # Extraer lineas de productos
    items = []
    sum_subtotals = Decimal("0.00")

    for det in detalles_el:
        if _strip_ns(det.tag) != "detalle":
            continue
        code = _child_text(det, "codigoPrincipal")
        desc = " ".join(_child_text(det, "descripcion").split())
        if not desc:
            continue

        qty_dec = Decimal(_child_text(det, "cantidad", "1") or "1")
        if qty_dec <= 0:
            qty_dec = Decimal("1")

        base_subtotal = to_decimal(_child_text(det, "precioTotalSinImpuesto", "0") or "0")
        discount = to_decimal(_child_text(det, "descuento", "0") or "0")
        unit_price_raw = Decimal(_child_text(det, "precioUnitario", "0") or "0")

        # Sumar impuestos de la linea (ej. IVA 15% si aplica) para que cuadre exacto con importeTotal
        tax_total = Decimal("0.00")
        tax_rate = 0.0
        impuestos_el = _find_child(det, "impuestos")
        if impuestos_el is not None:
            for imp in impuestos_el:
                if _strip_ns(imp.tag) != "impuesto":
                    continue
                val_txt = _child_text(imp, "valor", "0") or "0"
                tarifa_txt = _child_text(imp, "tarifa", "0") or "0"
                tax_total += to_decimal(val_txt)
                try:
                    t_num = float(tarifa_txt)
                    if t_num > tax_rate:
                        tax_rate = t_num
                except ValueError:
                    pass

        line_total = to_decimal(base_subtotal + tax_total)
        # Si no hay descuento ni impuesto, conservar precioUnitario limpio; si hay IVA/descuento, reflejar el precio efectivo
        if tax_total == Decimal("0.00") and discount == Decimal("0.00") and unit_price_raw > 0:
            effective_unit_price = round_money(unit_price_raw)
        else:
            effective_unit_price = round_money(line_total / qty_dec)

        sum_subtotals += line_total

        items.append({
            "code": code,
            "description": desc,
            "unit": _infer_unit(desc),
            "category": _infer_category(desc),
            "quantity": float(qty_dec),
            "unit_price": effective_unit_price,
            "tax_rate": tax_rate,
            "tax_amount": float(tax_total),
            "discount": float(discount),
            "subtotal": float(line_total),
        })

    if not items:
        raise AppError("La factura XML no contiene lineas de productos.")

    final_total = xml_total if xml_total > 0 else float(sum_subtotals)

    if buyer_email:
        extra_notes.append(f"Correo: {buyer_email}")

    return {
        "invoice_number": invoice_number,
        "access_key": access_key,
        "auth_status": auth_status,
        "issuer_name": issuer_name,
        "date": date_iso,
        "total": final_total,
        "xml_discount": xml_discount,
        "customer": {
            "name": buyer_name,
            "identification": buyer_id,
            "address": buyer_address,
            "phone": buyer_phone,
            "notes": " | ".join(extra_notes),
        },
        "items": items,
    }
