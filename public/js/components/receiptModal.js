/**
 * Modal de vista previa e impresion de factura / nota de venta.
 */

import { invoicesApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { formatDate, formatMoney, getAppSettings, statusBadgeHtml } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { closeModal, openModal } from "./modal.js";
import { showToast } from "./toast.js";

export async function openInvoiceReceiptModal(invoiceId) {
  let invoice;
  try {
    const res = await invoicesApi.getDetail(invoiceId);
    invoice = res.invoice;
  } catch (err) {
    showToast(err.message, "error");
    return;
  }

  const settings = getAppSettings();

  const itemsRows = (invoice.items || [])
    .map(
      (it) => `
      <tr>
        <td>
          <strong>${escapeHtml(it.description)}</strong>
          <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(it.unit)}</div>
        </td>
        <td class="text-right tabular">${escapeHtml(it.quantity)}</td>
        <td class="text-right tabular">${escapeHtml(formatMoney(it.unit_price))}</td>
        <td class="text-right tabular"><strong>${escapeHtml(formatMoney(it.subtotal))}</strong></td>
      </tr>
    `
    )
    .join("");

  const paymentsSection =
    invoice.payments && invoice.payments.length > 0
      ? `
      <div style="margin-top:16px; padding-top:12px; border-top:1px dashed var(--border-strong);">
        <strong style="font-size:13px;">Abonos aplicados a esta factura:</strong>
        <ul style="margin:8px 0 0; padding-left:18px; font-size:13px; color:var(--text-secondary);">
          ${invoice.payments
            .map(
              (p) =>
                `<li>${escapeHtml(formatDate(p.date))} — ${escapeHtml(formatMoney(p.allocated_amount))} (${escapeHtml(p.method)})${p.notes ? ` · ${escapeHtml(p.notes)}` : ""}</li>`
            )
            .join("")}
        </ul>
      </div>
    `
      : "";

  openModal({
    title: `Detalle de factura ${invoice.invoice_number}`,
    size: "lg",
    bodyHtml: `
      <div class="receipt-box printable-area">
        <div class="receipt-header">
          <img src="/images/logo-light.jpeg" alt="Logo" class="receipt-logo" />
          <h3>${escapeHtml(settings.business_name)}</h3>
          ${settings.business_address ? `<p>${escapeHtml(settings.business_address)}</p>` : ""}
          ${settings.business_phone ? `<p>Tel: ${escapeHtml(settings.business_phone)}</p>` : ""}
          <p style="margin-top:8px;">
            <strong>Nota de Venta ${escapeHtml(invoice.invoice_number)}</strong> · ${escapeHtml(formatDate(invoice.date))}
          </p>
        </div>

        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <div>
            <div style="font-size:12px; color:var(--text-muted);">Cliente</div>
            <strong>${escapeHtml(invoice.customer_name)}</strong>
            ${invoice.customer_phone ? `<div style="font-size:13px; color:var(--text-secondary);">Tel: ${escapeHtml(invoice.customer_phone)}</div>` : ""}
          </div>
          <div style="text-align:right;">
            <div style="font-size:12px; color:var(--text-muted); margin-bottom:4px;">Estado</div>
            ${statusBadgeHtml(invoice.status)}
          </div>
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="text-right">Cant.</th>
                <th class="text-right">Precio</th>
                <th class="text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody>${itemsRows}</tbody>
          </table>
        </div>

        <div class="invoice-total-box" style="margin-top:14px;">
          <div class="total-row">
            <span>Total factura</span>
            <strong class="tabular">${escapeHtml(formatMoney(invoice.total))}</strong>
          </div>
          <div class="total-row">
            <span>Abonado a esta factura</span>
            <strong class="tabular amount-paid">${escapeHtml(formatMoney(invoice.paid_amount))}</strong>
          </div>
          <div class="total-row grand">
            <span>Saldo pendiente de factura</span>
            <span class="tabular ${invoice.balance > 0 ? "amount-debt" : "amount-paid"}">${escapeHtml(formatMoney(invoice.balance))}</span>
          </div>
        </div>

        ${invoice.notes ? `<p style="margin-top:12px; font-size:13px; color:var(--text-secondary);"><strong>Nota:</strong> ${escapeHtml(invoice.notes)}</p>` : ""}
        ${invoice.created_by ? `<p style="margin-top:6px; font-size:12px; color:var(--text-muted);">Registrado por: @${escapeHtml(invoice.created_by)}</p>` : ""}
        ${invoice.voided ? `<div class="alert alert-warning" style="margin-top:12px;"><strong>Factura anulada:</strong> ${escapeHtml(invoice.void_reason)}</div>` : ""}
        ${paymentsSection}

        ${settings.receipt_footer ? `<p style="text-align:center; margin-top:18px; font-size:12.5px; color:var(--text-muted);">${escapeHtml(settings.receipt_footer)}</p>` : ""}
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="receiptCloseBtn">Cerrar</button>
      <button type="button" class="btn btn-primary" id="receiptPrintBtn">${icons.printer} Imprimir recibo</button>
    `,
    onMount: () => {
      document.getElementById("receiptCloseBtn")?.addEventListener("click", closeModal);
      document.getElementById("receiptPrintBtn")?.addEventListener("click", () => {
        document.body.classList.add("printing-modal");
        const cleanup = () => {
          document.body.classList.remove("printing-modal");
          window.removeEventListener("afterprint", cleanup);
        };
        window.addEventListener("afterprint", cleanup);
        window.print();
        setTimeout(cleanup, 1000);
      });
    },
  });
}
