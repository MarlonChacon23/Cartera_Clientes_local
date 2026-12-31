/**
 * Pantalla de Directorio y Cartera de Clientes.
 */

import { customersApi } from "../api/endpoints.js";
import { debounce, escapeHtml } from "../utils/dom.js";
import { formatDate, formatMoney } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { openCustomerModal } from "../components/customerModal.js";
import { openConfirmModal } from "../components/modal.js";
import { openPaymentModal } from "../components/paymentModal.js";
import { showToast } from "../components/toast.js";

export async function renderCustomersPage(container, app) {
  app.setHeader("Cartera de Clientes", "Consulta cuanto debe cada cliente y registra abonos o ventas");

  let search = "";
  let filter = "all";

  container.innerHTML = `
    <div class="toolbar">
      <div class="search-box">
        ${icons.search}
        <input id="custSearchInput" class="input" type="search" placeholder="Buscar por nombre, cedula/RUC, telefono o sector..." />
      </div>
      <div class="filter-pills" id="custFilterPills">
        <button type="button" class="pill-btn active" data-filter="all">Todos</button>
        <button type="button" class="pill-btn" data-filter="debt">Con deuda</button>
        <button type="button" class="pill-btn" data-filter="clear">Al dia</button>
      </div>
      <button type="button" class="btn btn-primary" id="newCustomerBtn">${icons.plus} Nuevo cliente</button>
    </div>

    <div class="card">
      <div id="customersTableContainer"></div>
    </div>
  `;

  async function loadTable() {
    const target = document.getElementById("customersTableContainer");
    if (!target) return;

    let customers = [];
    try {
      const res = await customersApi.list({ search, filter });
      customers = res.customers || [];
    } catch (err) {
      showToast(err.message, "error");
      return;
    }

    if (customers.length === 0) {
      target.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${icons.users}</div>
          <h3>${search ? "No encontramos coincidencias" : "Aun no hay clientes en esta vista"}</h3>
          <p>${search ? "Prueba con otro nombre o borra el filtro de busqueda." : "Registra a tus clientes frecuentes para llevar su cuenta al dia."}</p>
          ${!search ? `<button type="button" class="btn btn-primary" id="emptyNewCustBtn">${icons.plus} Crear primer cliente</button>` : ""}
        </div>
      `;
      document.getElementById("emptyNewCustBtn")?.addEventListener("click", () => {
        openCustomerModal({ onSaved: loadTable });
      });
      return;
    }

    const rowsHtml = customers
      .map(
        (c) => `
        <tr class="clickable" data-row-customer="${c.id}">
          <td>
            <div style="font-weight:700;">
              ${escapeHtml(c.name)}
              ${c.over_limit ? `<span class="badge badge-pending" style="margin-left:6px;">Sobre tope</span>` : ""}
            </div>
            <div style="font-size:12.5px; color:var(--text-muted);">
              ${c.identification ? `RUC/CI: ${escapeHtml(c.identification)} · ` : ""}
              ${c.phone ? escapeHtml(c.phone) : "Sin telefono"}
              ${c.address ? ` · ${escapeHtml(c.address)}` : ""}
            </div>
          </td>
          <td class="text-right tabular">${escapeHtml(formatMoney(c.total_billed))}</td>
          <td class="text-right tabular amount-paid">${escapeHtml(formatMoney(c.total_paid))}</td>
          <td class="text-right tabular ${c.balance > 0 ? "amount-debt" : "amount-paid"}" style="font-size:15.5px;">
            ${escapeHtml(formatMoney(c.balance))}
          </td>
          <td class="text-center">
            ${
              c.pending_invoices_count > 0
                ? `<span class="badge badge-partial">${c.pending_invoices_count} pendiente(s)</span>`
                : `<span class="badge badge-paid">Al dia</span>`
            }
          </td>
          <td style="font-size:13px; color:var(--text-muted);">${escapeHtml(formatDate(c.last_payment_date))}</td>
          <td class="text-right" data-stop-row>
            <div style="display:inline-flex; gap:6px;">
              <button type="button" class="btn btn-secondary btn-sm" data-sale-customer="${c.id}">+ Venta</button>
              ${
                c.balance > 0
                  ? `<button type="button" class="btn btn-success btn-sm" data-pay-customer="${c.id}">Abonar</button>`
                  : ""
              }
              ${
                app.isDeveloper()
                  ? `<button type="button" class="btn btn-danger-soft btn-sm" data-del-customer="${c.id}" title="Eliminar cliente">${icons.trash}</button>`
                  : ""
              }
            </div>
          </td>
        </tr>
      `
      )
      .join("");

    target.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th class="text-right">Total facturado</th>
              <th class="text-right">Total abonado</th>
              <th class="text-right">Saldo pendiente</th>
              <th class="text-center">Estado</th>
              <th>Ultimo abono</th>
              <th class="text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    target.querySelectorAll("[data-row-customer]").forEach((tr) => {
      tr.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-stop-row]")) return;
        app.navigate("customer-detail", { id: Number(tr.dataset.rowCustomer) });
      });
    });

    target.querySelectorAll("[data-sale-customer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        app.navigate("new-invoice", { customerId: Number(btn.dataset.saleCustomer) });
      });
    });

    target.querySelectorAll("[data-pay-customer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openPaymentModal({
          customerId: Number(btn.dataset.payCustomer),
          onSaved: loadTable,
        });
      });
    });

    target.querySelectorAll("[data-del-customer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cust = customers.find((x) => x.id === Number(btn.dataset.delCustomer));
        if (!cust) return;
        const extra =
          cust.invoice_count > 0 || cust.balance > 0
            ? ` Tiene ${cust.invoice_count} factura(s) y un saldo pendiente de ${formatMoney(cust.balance)}, los cuales tambien se eliminaran.`
            : "";
        openConfirmModal({
          title: "Eliminar cliente permanentemente",
          message: `¿Seguro que deseas eliminar a "${cust.name}"?${extra} Esta accion no se puede deshacer.`,
          confirmLabel: "Si, eliminar cliente",
          danger: true,
          onConfirm: async () => {
            try {
              await customersApi.remove(cust.id);
              showToast(`Cliente "${cust.name}" eliminado.`, "success");
              await loadTable();
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    });
  }

  document.getElementById("custSearchInput")?.addEventListener(
    "input",
    debounce((ev) => {
      search = ev.target.value;
      loadTable();
    }, 200)
  );

  document.querySelectorAll("#custFilterPills .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#custFilterPills .pill-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      filter = btn.dataset.filter;
      loadTable();
    });
  });

  document.getElementById("newCustomerBtn")?.addEventListener("click", () => {
    openCustomerModal({ onSaved: loadTable });
  });

  await loadTable();
}
