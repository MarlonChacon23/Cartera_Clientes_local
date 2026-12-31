/**
 * Pantalla de Historial General de Facturas.
 */

import { invoicesApi } from "../api/endpoints.js";
import { debounce, escapeHtml } from "../utils/dom.js";
import { formatDate, formatMoney, statusBadgeHtml } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { openConfirmModal } from "../components/modal.js";
import { openPaymentModal } from "../components/paymentModal.js";
import { openInvoiceReceiptModal } from "../components/receiptModal.js";
import { showToast } from "../components/toast.js";
import { openXmlImportModal } from "../components/xmlImportModal.js";

export async function renderInvoicesPage(container, app) {
  app.setHeader("Facturas y Ventas", "Revisa el estado individual de cada factura emitida");

  let search = "";
  let status = "all";

  container.innerHTML = `
    <div class="toolbar">
      <div class="search-box">
        ${icons.search}
        <input id="invSearchInput" class="input" type="search" placeholder="Buscar por numero (FAC-0001), cliente o nota..." />
      </div>
      <div class="filter-pills" id="invStatusPills">
        <button type="button" class="pill-btn active" data-status="all">Todas</button>
        <button type="button" class="pill-btn" data-status="pending">Pendientes / Parciales</button>
        <button type="button" class="pill-btn" data-status="paid">Pagadas</button>
        <button type="button" class="pill-btn" data-status="voided">Anuladas</button>
      </div>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-secondary" id="invListImportXmlBtn">${icons.upload} Importar XML</button>
        <button type="button" class="btn btn-primary" id="invListNewBtn">${icons.plusCircle} Nueva venta</button>
      </div>
    </div>

    <div class="card">
      <div id="invoicesTableContainer"></div>
    </div>
  `;

  async function loadTable() {
    const target = document.getElementById("invoicesTableContainer");
    if (!target) return;

    let invoices = [];
    try {
      const res = await invoicesApi.list({ search, status });
      invoices = res.invoices || [];
    } catch (err) {
      showToast(err.message, "error");
      return;
    }

    if (invoices.length === 0) {
      target.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${icons.receipt}</div>
          <h3>Sin facturas en esta vista</h3>
          <p>Cuando registres ventas apareceran aqui con su estado actualizado.</p>
        </div>
      `;
      return;
    }

    target.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Numero</th>
              <th>Fecha</th>
              <th>Cliente</th>
              <th class="text-right">Total</th>
              <th class="text-right">Abonado</th>
              <th class="text-right">Saldo</th>
              <th class="text-center">Estado</th>
              <th class="text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${invoices
              .map(
                (inv) => `
              <tr>
                <td><span class="debtor-name" data-open-receipt="${inv.id}">${escapeHtml(inv.invoice_number)}</span></td>
                <td>${escapeHtml(formatDate(inv.date))}</td>
                <td>
                  <span class="debtor-name" data-goto-cust="${inv.customer_id}">${escapeHtml(inv.customer_name)}</span>
                  <div style="font-size:12px; color:var(--text-muted);">${inv.item_count} producto(s)</div>
                </td>
                <td class="text-right tabular">${escapeHtml(formatMoney(inv.total))}</td>
                <td class="text-right tabular amount-paid">${escapeHtml(formatMoney(inv.paid_amount))}</td>
                <td class="text-right tabular ${inv.balance > 0 ? "amount-debt" : "amount-muted"}">
                  ${escapeHtml(formatMoney(inv.balance))}
                </td>
                <td class="text-center">${statusBadgeHtml(inv.status)}</td>
                <td class="text-right">
                  <div style="display:inline-flex; gap:6px;">
                    <button type="button" class="btn btn-secondary btn-sm" data-open-receipt="${inv.id}">Recibo</button>
                    ${
                      !inv.voided && inv.balance > 0
                        ? `<button type="button" class="btn btn-success btn-sm" data-pay-inv="${inv.id}" data-cust-id="${inv.customer_id}">Pagar</button>`
                        : ""
                    }
                    ${
                      app.isDeveloper() && !inv.voided && inv.paid_amount === 0
                        ? `<button type="button" class="btn btn-danger-soft btn-sm" data-void-inv="${inv.id}">Anular</button>`
                        : ""
                    }
                    ${
                      app.isDeveloper()
                        ? `<button type="button" class="btn btn-danger-soft btn-sm" data-del-inv="${inv.id}" title="Eliminar factura permanentemente">${icons.trash}</button>`
                        : ""
                    }
                  </div>
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    target.querySelectorAll("[data-goto-cust]").forEach((el) => {
      el.addEventListener("click", () => app.navigate("customer-detail", { id: Number(el.dataset.gotoCust) }));
    });
    target.querySelectorAll("[data-open-receipt]").forEach((btn) => {
      btn.addEventListener("click", () => openInvoiceReceiptModal(Number(btn.dataset.openReceipt)));
    });
    target.querySelectorAll("[data-pay-inv]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openPaymentModal({
          customerId: Number(btn.dataset.custId),
          invoiceId: Number(btn.dataset.payInv),
          onSaved: loadTable,
        });
      });
    });
    target.querySelectorAll("[data-void-inv]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const iid = Number(btn.dataset.voidInv);
        openConfirmModal({
          title: "Anular factura",
          message: "La factura quedara anulada y se descontara de la cartera del cliente.",
          confirmLabel: "Si, anular",
          danger: true,
          askReason: true,
          onConfirm: async (reason) => {
            try {
              await invoicesApi.void(iid, reason);
              showToast("Factura anulada.", "success");
              await loadTable();
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    });

    target.querySelectorAll("[data-del-inv]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inv = invoices.find((x) => x.id === Number(btn.dataset.delInv));
        if (!inv) return;
        const paidWarn =
          inv.paid_amount > 0
            ? ` Tiene ${formatMoney(inv.paid_amount)} en abonos aplicados que tambien se ajustaran automaticamente.`
            : "";
        openConfirmModal({
          title: `Eliminar factura ${inv.invoice_number}`,
          message: `¿Seguro que deseas borrar permanentemente la factura ${inv.invoice_number} de ${inv.customer_name} (${formatMoney(inv.total)})?${paidWarn} Esta accion no se puede deshacer.`,
          confirmLabel: "Si, borrar factura",
          danger: true,
          onConfirm: async () => {
            try {
              await invoicesApi.remove(inv.id);
              showToast(`Factura ${inv.invoice_number} eliminada.`, "success");
              await loadTable();
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    });
  }

  document.getElementById("invSearchInput")?.addEventListener(
    "input",
    debounce((ev) => {
      search = ev.target.value;
      loadTable();
    }, 200)
  );

  document.querySelectorAll("#invStatusPills .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#invStatusPills .pill-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      status = btn.dataset.status;
      loadTable();
    });
  });

  document.getElementById("invListImportXmlBtn")?.addEventListener("click", () => {
    openXmlImportModal({ onImported: loadTable });
  });
  document.getElementById("invListNewBtn")?.addEventListener("click", () => app.navigate("new-invoice"));

  await loadTable();
}
