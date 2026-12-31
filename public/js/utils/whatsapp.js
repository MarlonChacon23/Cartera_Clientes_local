/**
 * Genera un texto limpio de estado de cuenta listo para copiar y pegar en WhatsApp.
 */

import { formatDate, formatMoney, getAppSettings, todayInputDate } from "./format.js";

export function buildCustomerWhatsAppSummary(customer) {
  const settings = getAppSettings();
  const pendingInvoices = (customer.invoices || []).filter(
    (inv) => !inv.voided && inv.balance > 0
  );

  const lines = [
    `*${settings.business_name}*`,
    `Estado de cuenta — ${customer.name}`,
    `Fecha: ${formatDate(todayInputDate())}`,
    "",
  ];

  if (pendingInvoices.length === 0) {
    lines.push("Tu cuenta se encuentra al dia. Saldo pendiente: " + formatMoney(0));
  } else {
    lines.push("*Facturas pendientes:*");
    for (const inv of pendingInvoices) {
      const itemsText = (inv.items || [])
        .map((it) => `${it.quantity} ${it.unit} ${it.description}`)
        .join(", ");
      lines.push(
        `• ${inv.invoice_number} (${formatDate(inv.date)}): Total ${formatMoney(inv.total)} | Abonado ${formatMoney(inv.paid_amount)} | *Debe ${formatMoney(inv.balance)}*`
      );
      if (itemsText) {
        lines.push(`   _${itemsText}_`);
      }
    }
    lines.push("");
    lines.push(`Total facturado: ${formatMoney(customer.summary.total_billed)}`);
    lines.push(`Total abonado: ${formatMoney(customer.summary.total_paid)}`);
    lines.push(`*SALDO PENDIENTE TOTAL: ${formatMoney(customer.summary.balance)}*`);
  }

  if (settings.receipt_footer) {
    lines.push("");
    lines.push(settings.receipt_footer);
  }
  return lines.join("\n");
}
