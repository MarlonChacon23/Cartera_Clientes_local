/**
 * Modal de registro de pagos y abonos con logica HIBRIDA:
 * - Modo 1 (FIFO): Abono a cuenta general (aplica a las facturas mas antiguas primero)
 * - Modo 2 (Especifico): Pago dirigido a una factura puntual
 */

import { customersApi, paymentsApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { formatDate, formatMoney, isCurrentUserDeveloper, todayInputDate } from "../utils/format.js";
import { closeModal, openModal } from "./modal.js";
import { showToast } from "./toast.js";

const METHODS = ["Efectivo", "Transferencia", "Tarjeta", "Otro"];

export async function openPaymentModal({
  customerId = null,
  invoiceId = null,
  onSaved,
} = {}) {
  let debtors = [];
  if (!customerId) {
    try {
      const res = await customersApi.list({ filter: "debt" });
      debtors = res.customers || [];
    } catch (err) {
      showToast(err.message, "error");
      return;
    }
    if (debtors.length === 0) {
      showToast("No hay clientes con saldo pendiente en este momento.", "info");
      return;
    }
  }

  let selectedCustomerId = customerId || debtors[0].id;
  let customerDetail = null;
  let mode = invoiceId ? "specific" : "fifo";
  let selectedInvoiceId = invoiceId || null;

  async function loadDetail(cid) {
    const res = await customersApi.getDetail(cid);
    customerDetail = res.customer;
    const openInvoices = (customerDetail.invoices || []).filter(
      (i) => !i.voided && i.balance > 0
    );
    if (mode === "specific") {
      if (!openInvoices.some((i) => i.id === Number(selectedInvoiceId))) {
        selectedInvoiceId = openInvoices[0]?.id || null;
      }
    } else if (!selectedInvoiceId && openInvoices.length > 0) {
      selectedInvoiceId = openInvoices[0].id;
    }
    return openInvoices;
  }

  try {
    await loadDetail(selectedCustomerId);
  } catch (err) {
    showToast(err.message, "error");
    return;
  }

  function getOpenInvoices() {
    return (customerDetail?.invoices || []).filter((i) => !i.voided && i.balance > 0);
  }

  function getMaxAmount() {
    const openInvoices = getOpenInvoices();
    if (mode === "specific") {
      const inv = openInvoices.find((i) => i.id === Number(selectedInvoiceId));
      return inv ? inv.balance : 0;
    }
    return customerDetail?.summary?.balance || 0;
  }

  function renderBody() {
    const openInvoices = getOpenInvoices();
    const totalBalance = customerDetail?.summary?.balance || 0;

    return `
      <form id="paymentModalForm">
        ${
          !customerId
            ? `
            <div class="field" style="margin-bottom: 14px;">
              <label for="payCustomerSelect">Cliente *</label>
              <select id="payCustomerSelect" class="select">
                ${debtors
                  .map(
                    (c) =>
                      `<option value="${c.id}" ${c.id === Number(selectedCustomerId) ? "selected" : ""}>
                        ${escapeHtml(c.name)} — Debe ${escapeHtml(formatMoney(c.balance))}
                      </option>`
                  )
                  .join("")}
              </select>
            </div>
          `
            : `
            <div class="alert alert-info" style="margin-bottom: 14px; justify-content: space-between; align-items: center;">
              <div>
                <strong>${escapeHtml(customerDetail.name)}</strong><br/>
                <span>${openInvoices.length} factura(s) pendiente(s)</span>
              </div>
              <div style="text-align:right;">
                <small style="display:block;">Saldo actual</small>
                <strong class="tabular" style="font-size:18px;">${escapeHtml(formatMoney(totalBalance))}</strong>
              </div>
            </div>
          `
        }

        <label style="display:block; font-size:13px; font-weight:600; color: var(--text-secondary); margin-bottom:6px;">
          ¿Como deseas aplicar este abono?
        </label>
        <div class="mode-toggle">
          <button type="button" class="mode-option ${mode === "fifo" ? "selected" : ""}" data-mode="fifo">
            <strong>A la cuenta general</strong>
            <span>Se abona a las facturas mas antiguas primero (recomendado)</span>
          </button>
          <button type="button" class="mode-option ${mode === "specific" ? "selected" : ""}" data-mode="specific">
            <strong>A una factura especifica</strong>
            <span>Elige exactamente cual factura se esta pagando</span>
          </button>
        </div>

        <div id="specificInvoiceWrap" class="field ${mode === "specific" ? "" : "hidden"}" style="margin-bottom: 14px;">
          <label for="payInvoiceSelect">Factura a pagar *</label>
          <select id="payInvoiceSelect" class="select">
            ${openInvoices
              .map(
                (inv) =>
                  `<option value="${inv.id}" ${inv.id === Number(selectedInvoiceId) ? "selected" : ""}>
                    ${escapeHtml(inv.invoice_number)} (${escapeHtml(formatDate(inv.date))}) — Debe ${escapeHtml(formatMoney(inv.balance))} de ${escapeHtml(formatMoney(inv.total))}
                  </option>`
              )
              .join("")}
          </select>
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="payAmount">Monto que paga *</label>
            <div style="display:flex; gap:6px;">
              <input id="payAmount" class="input tabular" type="number" min="0.01" step="0.01" required
                max="${getMaxAmount()}" placeholder="0.00" />
              <button type="button" class="btn btn-secondary btn-sm" id="payFullBtn" title="Completar saldo total">
                Todo
              </button>
            </div>
            <span class="field-hint" id="payMaxHint">Maximo aplicable: ${escapeHtml(formatMoney(getMaxAmount()))}</span>
          </div>

          <div class="field">
            <label for="payMethod">Forma de pago</label>
            <select id="payMethod" class="select">
              ${METHODS.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("")}
            </select>
          </div>

          <div class="field">
            <label for="payDate">Fecha del abono</label>
            <input id="payDate" class="input" type="date" value="${todayInputDate()}" required
              ${isCurrentUserDeveloper() ? "" : "disabled"} />
            ${
              isCurrentUserDeveloper()
                ? ""
                : `<span class="field-hint">Fecha automatica de hoy (solo administrador puede cambiarla).</span>`
            }
          </div>

          <div class="field">
            <label for="payNotes">Nota / referencia (opcional)</label>
            <input id="payNotes" class="input" type="text" maxlength="300" placeholder="Ej. Transferencia banco, abono semanal" />
          </div>
        </div>
      </form>
    `;
  }

  function mountHandlers() {
    document.getElementById("payCancelBtn")?.addEventListener("click", closeModal);

    const customerSelect = document.getElementById("payCustomerSelect");
    customerSelect?.addEventListener("change", async () => {
      selectedCustomerId = Number(customerSelect.value);
      selectedInvoiceId = null;
      await loadDetail(selectedCustomerId);
      rerender();
    });

    document.querySelectorAll(".mode-option").forEach((btn) => {
      btn.addEventListener("click", () => {
        mode = btn.dataset.mode;
        rerender();
      });
    });

    const invSelect = document.getElementById("payInvoiceSelect");
    invSelect?.addEventListener("change", () => {
      selectedInvoiceId = Number(invSelect.value);
      const maxAmt = getMaxAmount();
      const amountEl = document.getElementById("payAmount");
      if (amountEl) amountEl.max = String(maxAmt);
      const hint = document.getElementById("payMaxHint");
      if (hint) hint.textContent = `Maximo aplicable: ${formatMoney(maxAmt)}`;
    });

    document.getElementById("payFullBtn")?.addEventListener("click", () => {
      const amountEl = document.getElementById("payAmount");
      if (amountEl) {
        amountEl.value = String(getMaxAmount().toFixed(2));
        amountEl.focus();
      }
    });

    document.getElementById("payAmount")?.focus();

    document.getElementById("paymentModalForm")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const saveBtn = document.getElementById("paySaveBtn");
      saveBtn.disabled = true;

      const payload = {
        customer_id: Number(selectedCustomerId),
        amount: Number(document.getElementById("payAmount").value),
        method: document.getElementById("payMethod").value,
        date: document.getElementById("payDate").value,
        notes: document.getElementById("payNotes").value.trim(),
        mode,
        invoice_id: mode === "specific" ? Number(document.getElementById("payInvoiceSelect").value) : null,
      };

      try {
        const res = await paymentsApi.create(payload);
        const applied = (res.payment.allocations || [])
          .map((a) => a.invoice_number)
          .join(", ");
        showToast(
          `Abono de ${formatMoney(res.payment.amount)} registrado${applied ? ` (${applied})` : ""}.`,
          "success",
          4200
        );
        closeModal();
        if (onSaved) onSaved(res.payment);
      } catch (err) {
        showToast(err.message, "error");
        saveBtn.disabled = false;
      }
    });
  }

  function rerender() {
    openModal({
      title: "Registrar abono o pago",
      bodyHtml: renderBody(),
      footerHtml: `
        <button type="button" class="btn btn-secondary" id="payCancelBtn">Cancelar</button>
        <button type="submit" form="paymentModalForm" class="btn btn-success" id="paySaveBtn">
          Guardar abono
        </button>
      `,
      onMount: mountHandlers,
    });
  }

  rerender();
}
