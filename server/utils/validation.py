"""Validaciones de entrada, redondeo financiero exacto y excepciones de negocio."""

from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re


class AppError(Exception):
    """Error controlado de negocio o validacion (nunca expone detalles internos)."""

    def __init__(self, message: str, status_code: int = 400, code: str = "VALIDATION_ERROR"):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


def now_iso() -> str:
    """Retorna fecha y hora local actual en formato YYYY-MM-DD HH:MM:SS."""
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_iso() -> str:
    """Retorna fecha local actual en formato YYYY-MM-DD."""
    return datetime.now().strftime("%Y-%m-%d")


def round_money(value) -> float:
    """Redondea montos monetarios con precision decimal exacta a 2 decimales."""
    try:
        dec = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        return float(dec)
    except (InvalidOperation, ValueError, TypeError):
        raise AppError("El valor numerico ingresado no es valido.")


def to_decimal(value) -> Decimal:
    try:
        return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError):
        raise AppError("El monto ingresado no es valido.")


def require_text(value, field_name: str, max_len: int = 160) -> str:
    if not isinstance(value, str):
        raise AppError(f"El campo '{field_name}' es obligatorio.")
    cleaned = value.strip()
    if not cleaned:
        raise AppError(f"El campo '{field_name}' no puede estar vacio.")
    if len(cleaned) > max_len:
        raise AppError(f"El campo '{field_name}' no puede superar {max_len} caracteres.")
    return cleaned


def optional_text(value, field_name: str = "campo", max_len: int = 500) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        value = str(value)
    cleaned = value.strip()
    if len(cleaned) > max_len:
        raise AppError(f"El campo '{field_name}' no puede superar {max_len} caracteres.")
    return cleaned


def require_positive_number(value, field_name: str, allow_zero: bool = False) -> float:
    try:
        num = float(Decimal(str(value)))
    except (InvalidOperation, ValueError, TypeError):
        raise AppError(f"El campo '{field_name}' debe ser un numero valido.")
    if allow_zero:
        if num < 0:
            raise AppError(f"El campo '{field_name}' no puede ser negativo.")
    else:
        if num <= 0:
            raise AppError(f"El campo '{field_name}' debe ser mayor que cero.")
    if num > 999_999_999:
        raise AppError(f"El campo '{field_name}' excede el limite permitido.")
    return num


def require_int_id(value, field_name: str = "ID") -> int:
    try:
        num = int(value)
        if num <= 0:
            raise ValueError
        return num
    except (ValueError, TypeError):
        raise AppError(f"El identificador '{field_name}' no es valido.")


def validate_date(value: str | None) -> str:
    """Valida una fecha YYYY-MM-DD (o YYYY-MM-DD HH:MM:SS) o usa la fecha actual."""
    if not value:
        return today_iso()
    if not isinstance(value, str):
        raise AppError("La fecha ingresada no es valida.")
    cleaned = value.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", cleaned):
        try:
            datetime.strptime(cleaned, "%Y-%m-%d")
            return cleaned
        except ValueError:
            raise AppError("La fecha ingresada no existe en el calendario.")
    if re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", cleaned):
        try:
            datetime.strptime(cleaned, "%Y-%m-%d %H:%M:%S")
            return cleaned[:10]
        except ValueError:
            raise AppError("La fecha y hora ingresadas no son validas.")
    raise AppError("Formato de fecha invalido. Use AAAA-MM-DD.")


ALLOWED_PAYMENT_METHODS = {"Efectivo", "Transferencia", "Tarjeta", "Otro"}
ALLOWED_PAYMENT_MODES = {"fifo", "specific"}
ALLOWED_CATEGORIES = {
    "Ganado / Vacunos",
    "Cerdos",
    "Aves / Pollos",
    "Granos / Maiz",
    "Perros / Gatos",
    "Suplementos / Otros",
    # Retrocompatibilidad con categorias previas
    "Perros",
    "Gatos",
    "Aves / Otros",
    "Snacks",
    "Accesorios",
    "Otro",
}
