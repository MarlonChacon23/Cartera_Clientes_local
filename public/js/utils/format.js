/**
 * Formateo de monedas, fechas y estados financieros.
 */

let currentSettings = {
  currency_symbol: "$",
  currency_decimals: 2,
  business_name: "Tienda de Mascotas & Concentrados",
  business_phone: "",
  business_address: "",
  receipt_footer: "Gracias por tu compra y confianza.",
};

let currentUserRole = "local";

export function setCurrentUserRole(role) {
  currentUserRole = role || "local";
}

export function isCurrentUserDeveloper() {
  return currentUserRole === "developer";
}

export function setAppSettings(settings) {
  if (settings && typeof settings === "object") {
    currentSettings = { ...currentSettings, ...settings };
  }
}

export function getAppSettings() {
  return currentSettings;
}

export function formatMoney(amount) {
  const num = Number(amount || 0);
  const decimals = Number(currentSettings.currency_decimals ?? 2);
  const formatted = num.toLocaleString("es-EC", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${currentSettings.currency_symbol} ${formatted}`;
}

export function formatDate(dateStr) {
  if (!dateStr) return "—";
  const parts = String(dateStr).slice(0, 10).split("-");
  if (parts.length !== 3) return dateStr;
  const [y, m, d] = parts;
  const months = [
    "ene", "feb", "mar", "abr", "may", "jun",
    "jul", "ago", "sep", "oct", "nov", "dic",
  ];
  const monthLabel = months[Number(m) - 1] || m;
  return `${Number(d)} ${monthLabel} ${y}`;
}

export function todayInputDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function statusBadgeHtml(status) {
  const map = {
    Pagada: "badge-paid",
    Parcial: "badge-partial",
    Pendiente: "badge-pending",
    Anulada: "badge-void",
  };
  const cls = map[status] || "badge-info";
  return `<span class="badge ${cls}">${status}</span>`;
}
