/**
 * Ficha detallada del cliente (Estado de cuenta hibrido: saldo global + detalle de cada factura y abono).
 */

import { customersApi, invoicesApi, paymentsApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { formatDate, formatMoney, statusBadgeHtml } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { buildCustomerWhatsAppSummary } from "../utils/whatsapp.js";
import { openCustomerModal } from "../components/customerModal.js";
import { openConfirmModal } from "../components/modal.js";
import { openPaymentModal } from "../components/paymentModal.js";
import { openInvoiceReceiptModal } from "../components/receiptModal.js";
import { showToast } from "../components/toast.js";

export async function renderCustomerDetailPage(container, app, params = {}) {
  const customerId = params.id;
  if (!customerId) {
    app.navigate("customers");
    return;
  }

  let activeTab = params.tab || "invoices";
  let customer = null;

  async function refresh() {
    try {
      const res = await customersApi.getDetail(customerId);
      customer = res.customer;
    } catch (err) {
      showToast(err.message, "error");
      app.navigate("customers");
      return;
    }

    app.setHeader(customer.name, "Estado de cuenta, facturas y abonos del cliente");
    renderView();
  }

  function renderTabContent() {
    if (activeTab === "invoices") {
      if (customer.invoices.length === 0) {
        return `
          <div class="empty-state">
            <div class="empty-state-icon">${icons.receipt}</div>
            <h3>Sin facturas registradas</h3>
            <p>Aun no se han registrado ventas para este cliente.</p>
            <button type="button" class="btn btn-primary" id="tabNewSaleBtn">${icons.plusCircle} Registrar primera venta</button>
          </div>
        `;
      }

      return `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Factura</th>
                <th>Fecha</th>
                <th>Productos</th>
                <th class="text-right">Total</th>
                <th class="text-right">Abonado</th>
                <th class="text-right">Pendiente</th>
                <th class="text-center">Estado</th>
                <th class="text-right no-print">Acciones</th>
              </tr>
            </thead>
            <tbody>
              ${customer.invoices
                .map((inv) => {
                  const previewItems = (inv.items || [])
                    .map((it) => `${it.quantity} ${it.unit} ${it.description}`)
                    .join(", ");
                  return `
                  <tr>
                    <td><span class="debtor-name" data-view-invoice="${inv.id}">${escapeHtml(inv.invoice_number)}</span></td>
                    <td>${escapeHtml(formatDate(inv.date))}</td>
                    <td style="max-width:260px;">
                      <div style="font-size:13px; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(previewItems)}">
                        ${escapeHtml(previewItems || "—")}
                      </div>
                      ${inv.notes ? `<div style="font-size:12px; color:var(--text-muted);">${escapeHtml(inv.notes)}</div>` : ""}
                    </td>
                    <td class="text-right tabular">${escapeHtml(formatMoney(inv.total))}</td>
                    <td class="text-right tabular amount-paid">${escapeHtml(formatMoney(inv.paid_amount))}</td>
                    <td class="text-right tabular ${inv.balance > 0 ? "amount-debt" : "amount-muted"}">
                      ${escapeHtml(formatMoney(inv.balance))}
                    </td>
                    <td class="text-center">${statusBadgeHtml(inv.status)}</td>
                    <td class="text-right no-print">
                      <div style="display:inline-flex; gap:6px;">
                        <button type="button" class="btn btn-secondary btn-sm" data-view-invoice="${inv.id}">Ver</button>
                        ${
                          !inv.voided && inv.balance > 0
                            ? `<button type="button" class="btn btn-success btn-sm" data-pay-invoice="${inv.id}">Pagar</button>`
                            : ""
                        }
                        ${
                          app.isDeveloper() && !inv.voided && inv.paid_amount === 0
                            ? `<button type="button" class="btn btn-danger-soft btn-sm" data-void-invoice="${inv.id}">Anular</button>`
                            : ""
                        }
                        ${
                          app.isDeveloper()
                            ? `<button type="button" class="btn btn-danger-soft btn-sm" data-del-invoice="${inv.id}" title="Eliminar factura permanentemente">${icons.trash}</button>`
                            : ""
                        }
                      </div>
                    </td>
                  </tr>
                `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;
    }

    if (activeTab === "payments") {
      if (customer.payments.length === 0) {
        return `
          <div class="empty-state">
            <div class="empty-state-icon">${icons.cash}</div>
            <h3>Sin abonos registrados</h3>
            <p>Cuando el cliente realice pagos o abonos parciales apareceran aqui.</p>
          </div>
        `;
      }

      return `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Forma de pago</th>
                <th>Aplicado a</th>
                <th>Nota</th>
                <th class="text-right">Monto</th>
                <th class="text-center">Estado</th>
                <th class="text-right no-print">Acciones</th>
              </tr>
            </thead>
            <tbody>
              ${customer.payments
                .map((p) => {
                  const applied = (p.allocations || [])
                    .map((a) => `${a.invoice_number} (${formatMoney(a.amount)})`)
                    .join(", ");
                  return `
                  <tr>
                    <td>${escapeHtml(formatDate(p.date))}</td>
                    <td><strong>${escapeHtml(p.method)}</strong></td>
                    <td style="font-size:13px; color:var(--text-secondary);">
                      ${escapeHtml(applied || (p.voided ? "Revertido" : "—"))}
                    </td>
                    <td style="font-size:13px; color:var(--text-muted);">
                      ${escapeHtml(p.notes || p.void_reason || "—")}
                      ${app.isDeveloper() && p.created_by ? `<div style="font-size:11.5px; color:var(--text-muted);">Por @${escapeHtml(p.created_by)}</div>` : ""}
                    </td>
                    <td class="text-right tabular ${p.voided ? "amount-muted" : "amount-paid"}">
                      ${escapeHtml(formatMoney(p.amount))}
                    </td>
                    <td class="text-center">
                      ${p.voided ? `<span class="badge badge-void">Anulado</span>` : `<span class="badge badge-paid">Aplicado</span>`}
                    </td>
                    <td class="text-right no-print">
                      ${
                        app.isDeveloper() && !p.voided
                          ? `<button type="button" class="btn btn-danger-soft btn-sm" data-void-payment="${p.id}">Anular</button>`
                          : ""
                      }
                    </td>
                  </tr>
                `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;
    }

    // Tab: Extracto cronologico
    if (customer.ledger.length === 0) {
      return `
        <div class="empty-state">
          <div class="empty-state-icon">${icons.wallet}</div>
          <h3>Historial vacio</h3>
          <p>Aqui veras cada compra y cada abono en orden cronologico con el saldo paso a paso.</p>
        </div>
      `;
    }

    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Movimiento</th>
              <th class="text-right">Cargo (+)</th>
              <th class="text-right">Abono (−)</th>
              <th class="text-right">Saldo acumulado</th>
            </tr>
          </thead>
          <tbody>
            ${customer.ledger
              .map(
                (ev) => `
              <tr>
                <td>${escapeHtml(formatDate(ev.date))}</td>
                <td>
                  <strong>${escapeHtml(ev.description)}</strong>
                  ${ev.notes ? `<div style="font-size:12px; color:var(--text-muted);">${escapeHtml(ev.notes)}</div>` : ""}
                </td>
                <td class="text-right tabular ${ev.delta > 0 ? "amount-debt" : "amount-muted"}">
                  ${ev.delta > 0 ? escapeHtml(formatMoney(ev.delta)) : "—"}
                </td>
                <td class="text-right tabular ${ev.delta < 0 ? "amount-paid" : "amount-muted"}">
                  ${ev.delta < 0 ? escapeHtml(formatMoney(Math.abs(ev.delta))) : "—"}
                </td>
                <td class="text-right tabular" style="font-weight:700;">
                  ${escapeHtml(formatMoney(ev.running_balance))}
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderView() {
    const s = customer.summary;

    container.innerHTML = `
      <div class="no-print" style="margin-bottom:14px;">
        <button type="button" class="btn btn-ghost btn-sm" id="backToCustomersBtn">
          ${icons.arrowLeft} Volver a clientes
        </button>
      </div>

      <div class="printable-area">
        <div class="customer-hero">
          <div class="customer-hero-info">
            <h2>
              ${escapeHtml(customer.name)}
              ${s.over_limit ? `<span class="badge badge-pending">Supera tope de credito</span>` : ""}
            </h2>
            <div class="customer-meta-row">
              ${customer.identification ? `<span><strong>RUC / Cedula:</strong> ${escapeHtml(customer.identification)}</span>` : ""}
              <span><strong>Tel / WhatsApp:</strong> ${escapeHtml(customer.phone || "No registrado")}</span>
              ${customer.address ? `<span><strong>Direccion:</strong> ${escapeHtml(customer.address)}</span>` : ""}
              ${customer.credit_limit > 0 ? `<span><strong>Tope sugerido:</strong> ${escapeHtml(formatMoney(customer.credit_limit))}</span>` : ""}
            </div>
            ${customer.notes ? `<p style="margin:8px 0 0; font-size:13.5px; color:var(--text-muted);">${escapeHtml(customer.notes)}</p>` : ""}
          </div>

          <div style="display:flex; gap:8px; flex-wrap:wrap;" class="no-print">
            <button type="button" class="btn btn-primary" id="cdNewInvoiceBtn">${icons.plusCircle} Nueva venta</button>
            ${
              s.balance > 0
                ? `<button type="button" class="btn btn-success" id="cdNewPaymentBtn">${icons.cash} Registrar abono</button>`
                : ""
            }
            <button type="button" class="btn btn-secondary" id="cdCopyWhatsappBtn">${icons.copy} Copiar para WhatsApp</button>
            <button type="button" class="btn btn-secondary" id="cdPrintBtn">${icons.printer} Imprimir</button>
            <button type="button" class="btn btn-ghost" id="cdEditBtn">${icons.edit} Editar</button>
            ${
              app.isDeveloper()
                ? `<button type="button" class="btn btn-danger-soft" id="cdDeleteBtn">${icons.trash} Eliminar</button>`
                : ""
            }
          </div>
        </div>

        <div class="summary-strip">
          <div class="summary-box">
            <span>Total facturado (${s.invoice_count} factura(s))</span>
            <strong class="tabular">${escapeHtml(formatMoney(s.total_billed))}</strong>
          </div>
          <div class="summary-box">
            <span>Total abonado (${s.payment_count} abono(s))</span>
            <strong class="tabular amount-paid">${escapeHtml(formatMoney(s.total_paid))}</strong>
          </div>
          <div class="summary-box ${s.balance > 0 ? "balance-box" : "balance-clear"}">
            <span>Saldo pendiente actual (${s.pending_invoices_count} abierta(s))</span>
            <strong class="tabular ${s.balance > 0 ? "amount-debt" : "amount-paid"}">${escapeHtml(formatMoney(s.balance))}</strong>
          </div>
        </div>

        <div class="card">
          <div class="tabs no-print">
            <button type="button" class="tab-btn ${activeTab === "invoices" ? "active" : ""}" data-tab="invoices">
              Facturas (${customer.invoices.length})
            </button>
            <button type="button" class="tab-btn ${activeTab === "payments" ? "active" : ""}" data-tab="payments">
              Abonos y Pagos (${customer.payments.length})
            </button>
            <button type="button" class="tab-btn ${activeTab === "ledger" ? "active" : ""}" data-tab="ledger">
              Extracto completo (${customer.ledger.length})
            </button>
          </div>
          <div id="customerTabPanel">${renderTabContent()}</div>
        </div>
      </div>
    `;

    document.getElementById("backToCustomersBtn")?.addEventListener("click", () => app.navigate("customers"));
    document.getElementById("cdNewInvoiceBtn")?.addEventListener("click", () => {
      app.navigate("new-invoice", { customerId: customer.id });
    });
    document.getElementById("tabNewSaleBtn")?.addEventListener("click", () => {
      app.navigate("new-invoice", { customerId: customer.id });
    });
    document.getElementById("cdNewPaymentBtn")?.addEventListener("click", () => {
      openPaymentModal({ customerId: customer.id, onSaved: refresh });
    });
    document.getElementById("cdPrintBtn")?.addEventListener("click", () => window.print());
    document.getElementById("cdEditBtn")?.addEventListener("click", () => {
      openCustomerModal({ customer, onSaved: refresh });
    });

    document.getElementById("cdCopyWhatsappBtn")?.addEventListener("click", async () => {
      const text = buildCustomerWhatsAppSummary(customer);
      try {
        await navigator.clipboard.writeText(text);
        showToast("Resumen copiado. Ya puedes pegarlo en WhatsApp.", "success");
      } catch {
        // Fallback si el navegador bloquea clipboard sin HTTPS
        const ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        showToast("Resumen copiado para WhatsApp.", "success");
      }
    });

    document.getElementById("cdDeleteBtn")?.addEventListener("click", () => {
      const warnExtra =
        s.invoice_count > 0 || s.payment_count > 0
          ? ` Esto eliminara permanentemente sus ${s.invoice_count} factura(s), ${s.payment_count} abono(s) y su saldo pendiente de ${formatMoney(s.balance)}.`
          : "";
      openConfirmModal({
        title: "Eliminar cliente permanentemente",
        message: `¿Seguro que deseas eliminar a "${customer.name}"?${warnExtra} Esta accion no se puede deshacer.`,
        confirmLabel: "Si, eliminar cliente",
        danger: true,
        onConfirm: async () => {
          try {
            await customersApi.remove(customer.id);
            showToast("Cliente eliminado correctamente.", "success");
            app.navigate("customers");
          } catch (err) {
            showToast(err.message, "error");
          }
        },
      });
    });

    container.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.tab;
        renderView();
      });
    });

    container.querySelectorAll("[data-view-invoice]").forEach((btn) => {
      btn.addEventListener("click", () => openInvoiceReceiptModal(Number(btn.dataset.viewInvoice)));
    });

    container.querySelectorAll("[data-pay-invoice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openPaymentModal({
          customerId: customer.id,
          invoiceId: Number(btn.dataset.payInvoice),
          onSaved: refresh,
        });
      });
    });

    container.querySelectorAll("[data-void-invoice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const iid = Number(btn.dataset.voidInvoice);
        openConfirmModal({
          title: "Anular factura",
          message: "La factura quedara marcada como anulada y se descontara del saldo del cliente.",
          confirmLabel: "Anular factura",
          danger: true,
          askReason: true,
          onConfirm: async (reason) => {
            try {
              await invoicesApi.void(iid, reason);
              showToast("Factura anulada correctamente.", "success");
              await refresh();
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    });

    container.querySelectorAll("[data-del-invoice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inv = (customer.invoices || []).find((x) => x.id === Number(btn.dataset.delInvoice));
        if (!inv) return;
        const paidWarn =
          inv.paid_amount > 0
            ? ` Tiene ${formatMoney(inv.paid_amount)} en abonos aplicados que tambien se ajustaran automaticamente.`
            : "";
        openConfirmModal({
          title: `Eliminar factura ${inv.invoice_number}`,
          message: `¿Seguro que deseas borrar permanentemente la factura ${inv.invoice_number} (${formatMoney(inv.total)})?${paidWarn} Esta accion no se puede deshacer.`,
          confirmLabel: "Si, borrar factura",
          danger: true,
          onConfirm: async () => {
            try {
              await invoicesApi.remove(inv.id);
              showToast(`Factura ${inv.invoice_number} eliminada.`, "success");
              await refresh();
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    });

    container.querySelectorAll("[data-void-payment]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = Number(btn.dataset.voidPayment);
        openConfirmModal({
          title: "Anular abono",
          message: "Al anular este abono, las facturas a las que se aplico volveran a mostrar su saldo pendiente automaticamente.",
          confirmLabel: "Anular abono",
          danger: true,
          askReason: true,
          onConfirm: async (reason) => {
            try {
              await paymentsApi.void(pid, reason);
              showToast("Abono anulado y saldos recalculados.", "success");
              await refresh();
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    });
  }

  await refresh();
}
