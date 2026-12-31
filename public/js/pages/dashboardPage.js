/**
 * Pantalla Principal (Dashboard visual con accesos rapidos, KPIs, graficas SVG y operacion diaria).
 */

import { dashboardApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { formatDate, formatMoney, getAppSettings } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { renderInvoiceStatusDonut, renderWeeklyBarChart } from "../components/charts.js";
import { openCustomerModal } from "../components/customerModal.js";
import { openPaymentModal } from "../components/paymentModal.js";
import { openInvoiceReceiptModal } from "../components/receiptModal.js";
import { showToast } from "../components/toast.js";

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return "Buenos dias";
  if (h < 19) return "Buenas tardes";
  return "Buenas noches";
}

function getLongTodayEs() {
  try {
    const str = new Date().toLocaleDateString("es-EC", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    return str.charAt(0).toUpperCase() + str.slice(1);
  } catch {
    return "";
  }
}

export async function renderDashboardPage(container, app) {
  app.setHeader("Dashboard", "Panel de control general de tu cartera de clientes");

  container.innerHTML = `<div class="card"><div class="card-body">Cargando panel de control...</div></div>`;

  let data;
  try {
    data = await dashboardApi.getSummary();
  } catch (err) {
    showToast(err.message, "error");
    return;
  }

  const settings = getAppSettings();
  const currentUser = app.getCurrentUser();
  const displayUser = currentUser?.full_name || currentUser?.username || "admin";
  const roleTag = app.isDeveloper()
    ? `<span class="badge badge-info">Modo Desarrollador</span>`
    : `<span class="badge badge-paid">Mostrador Local</span>`;
  const { kpis, charts, top_debtors: debtors, recent_activity: activity } = data;

  const monthCollectionPct =
    kpis.billed_month > 0
      ? Math.min(100, Math.round((kpis.paid_month / kpis.billed_month) * 100))
      : 0;

  const maxDebt = debtors.length > 0 ? Math.max(...debtors.map((d) => d.balance), 1) : 1;

  const debtorsHtml =
    debtors.length === 0
      ? `
      <div class="empty-state">
        <div class="empty-state-icon">${icons.users}</div>
        <h3>Cartera limpia — sin saldos pendientes</h3>
        <p>Cuando registres ventas a credito aqui veras de inmediato quienes deben y podras abonar con un clic.</p>
        <button type="button" class="btn btn-primary" id="dashNewSaleEmpty">${icons.plusCircle} Registrar primera venta</button>
      </div>
    `
      : debtors
          .map((c) => {
            const pct = Math.max(8, Math.round((c.balance / maxDebt) * 100));
            return `
              <div class="debtor-row">
                <div class="debtor-main" style="flex:1;">
                  <div class="debtor-name" data-open-customer="${c.id}">
                    ${escapeHtml(c.name)}
                    ${c.over_limit ? `<span class="badge badge-pending" style="margin-left:6px;">Sobre tope</span>` : ""}
                  </div>
                  <div class="debtor-meta">
                    ${c.pending_invoices_count} factura(s) abierta(s)
                    ${c.phone ? ` · ${escapeHtml(c.phone)}` : ""}
                  </div>
                  <div class="debt-bar-track">
                    <div class="debt-bar-fill" style="width:${pct}%;"></div>
                  </div>
                </div>
                <div class="debtor-right">
                  <span class="amount-debt tabular">${escapeHtml(formatMoney(c.balance))}</span>
                  <button type="button" class="btn btn-success btn-sm" data-pay-customer="${c.id}">Abonar</button>
                </div>
              </div>
            `;
          })
          .join("");

  const activityHtml =
    activity.length === 0
      ? `
      <div class="empty-state">
        <div class="empty-state-icon">${icons.receipt}</div>
        <h3>Sin movimientos recientes</h3>
        <p>Aqui iran apareciendo las facturas emitidas y los abonos registrados en caja.</p>
      </div>
    `
      : activity
          .map(
            (ev) => `
          <div class="activity-row">
            <div style="display:flex; align-items:center; gap:11px; min-width:0;">
              <div class="activity-dot ${ev.type === "payment" ? "green" : "orange"}">
                ${ev.type === "payment" ? icons.cash : icons.receipt}
              </div>
              <div class="debtor-main">
                <div style="font-weight:600; cursor:pointer;" data-activity-type="${ev.type}" data-activity-id="${ev.id}" data-customer-id="${ev.customer_id}">
                  ${escapeHtml(ev.customer_name)}
                </div>
                <div class="debtor-meta">${escapeHtml(ev.label)} · ${escapeHtml(formatDate(ev.date))}</div>
              </div>
            </div>
            <div class="tabular ${ev.type === "payment" ? "amount-paid" : "amount-debt"}" style="flex-shrink:0;">
              ${ev.type === "payment" ? "−" : "+"} ${escapeHtml(formatMoney(ev.amount))}
            </div>
          </div>
        `
          )
          .join("");

  container.innerHTML = `
    <!-- Banner de bienvenida + accesos rapidos tipo mostrador -->
    <section class="dash-welcome">
      <div class="dash-welcome-text">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
          <span class="dash-date-pill" style="margin-bottom:0;">${escapeHtml(getLongTodayEs())}</span>
          ${roleTag}
        </div>
        <h2>${escapeHtml(getGreeting())}, ${escapeHtml(displayUser)}</h2>
        <p>Panel principal de <strong>${escapeHtml(settings.business_name)}</strong>. Elige una accion rapida o revisa el estado actual de tu cartera.</p>
      </div>
      <div class="quick-actions-grid">
        <button type="button" class="quick-tile tile-primary" id="qaNewSale">
          <div class="quick-tile-icon">${icons.plusCircle}</div>
          <div>
            <strong>Nueva Venta</strong>
            <span>Crear o importar factura</span>
          </div>
        </button>
        <button type="button" class="quick-tile tile-success" id="qaNewPayment">
          <div class="quick-tile-icon">${icons.cash}</div>
          <div>
            <strong>Registrar Abono</strong>
            <span>Restar a una cuenta</span>
          </div>
        </button>
        <button type="button" class="quick-tile tile-neutral" id="qaNewCustomer">
          <div class="quick-tile-icon">${icons.userPlus}</div>
          <div>
            <strong>Nuevo Cliente</strong>
            <span>${kpis.total_customers} registrado(s)</span>
          </div>
        </button>
        <button type="button" class="quick-tile tile-amber" id="qaProducts">
          <div class="quick-tile-icon">${icons.package}</div>
          <div>
            <strong>Catalogo</strong>
            <span>${kpis.products_count} producto(s)</span>
          </div>
        </button>
      </div>
    </section>

    <!-- 4 KPIs principales -->
    <section class="kpi-grid">
      <div class="kpi-card highlight">
        <div class="kpi-top">
          <span class="kpi-label">Cartera total por cobrar</span>
          <div class="kpi-icon orange">${icons.wallet}</div>
        </div>
        <div class="kpi-value tabular">${escapeHtml(formatMoney(kpis.total_receivable))}</div>
        <div class="kpi-sub">${kpis.open_invoices_count} factura(s) abiertas · ${kpis.recovery_rate}% cobrado historico</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Clientes con saldo</span>
          <div class="kpi-icon red">${icons.users}</div>
        </div>
        <div class="kpi-value tabular">${kpis.customers_with_debt}</div>
        <div class="kpi-sub">
          de ${kpis.total_customers} cliente(s)${kpis.customers_over_limit > 0 ? ` · <strong>${kpis.customers_over_limit} sobre tope</strong>` : ""}
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Facturado este mes</span>
          <div class="kpi-icon blue">${icons.receipt}</div>
        </div>
        <div class="kpi-value tabular">${escapeHtml(formatMoney(kpis.billed_month))}</div>
        <div class="kpi-sub">Hoy: <strong>${escapeHtml(formatMoney(kpis.billed_today))}</strong></div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Cobrado este mes</span>
          <div class="kpi-icon green">${icons.cash}</div>
        </div>
        <div class="kpi-value tabular amount-paid">${escapeHtml(formatMoney(kpis.paid_month))}</div>
        <div class="kpi-sub">Hoy: <strong>${escapeHtml(formatMoney(kpis.paid_today))}</strong></div>
        ${
          kpis.billed_month > 0
            ? `<div class="mini-progress" title="${monthCollectionPct}% cobrado respecto a lo facturado este mes">
                 <div class="mini-progress-fill" style="width:${monthCollectionPct}%;"></div>
               </div>`
            : ""
        }
      </div>
    </section>

    <!-- Fila de Graficas Visuales -->
    <section class="charts-grid">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title" style="display:flex; align-items:center; gap:8px;">
            ${icons.chart} Facturado vs. Cobrado (ultimos 7 dias)
          </h2>
        </div>
        <div class="card-body">
          ${renderWeeklyBarChart(charts?.daily_7d || [])}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Estado de facturas</h2>
          <button type="button" class="btn btn-ghost btn-sm" id="dashGoInvoicesChart">Ver detalle</button>
        </div>
        <div class="card-body">
          ${renderInvoiceStatusDonut(charts?.invoice_status)}
        </div>
      </div>
    </section>

    <!-- Fila operativa: Quienes deben hoy + Ultimos movimientos -->
    <section class="dashboard-grid">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Quienes deben hoy</h2>
          <button type="button" class="btn btn-ghost btn-sm" id="dashSeeAllCustomers">Ver todos los clientes</button>
        </div>
        <div class="card-body" style="padding-top:8px; padding-bottom:8px;">
          ${debtorsHtml}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Ultimos movimientos</h2>
          <button type="button" class="btn btn-ghost btn-sm" id="dashSeeAllInvoices">Ver facturas</button>
        </div>
        <div class="card-body" style="padding-top:8px; padding-bottom:8px;">
          ${activityHtml}
        </div>
      </div>
    </section>
  `;

  document.getElementById("qaNewSale")?.addEventListener("click", () => app.navigate("new-invoice"));
  document.getElementById("qaNewPayment")?.addEventListener("click", () => {
    openPaymentModal({ onSaved: () => app.reloadCurrentPage() });
  });
  document.getElementById("qaNewCustomer")?.addEventListener("click", () => {
    openCustomerModal({ onSaved: () => app.reloadCurrentPage() });
  });
  document.getElementById("qaProducts")?.addEventListener("click", () => app.navigate("products"));

  document.getElementById("dashNewSaleEmpty")?.addEventListener("click", () => app.navigate("new-invoice"));
  document.getElementById("dashSeeAllCustomers")?.addEventListener("click", () => app.navigate("customers"));
  document.getElementById("dashSeeAllInvoices")?.addEventListener("click", () => app.navigate("invoices"));
  document.getElementById("dashGoInvoicesChart")?.addEventListener("click", () => app.navigate("invoices"));

  container.querySelectorAll("[data-open-customer]").forEach((el) => {
    el.addEventListener("click", () => app.navigate("customer-detail", { id: Number(el.dataset.openCustomer) }));
  });

  container.querySelectorAll("[data-pay-customer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openPaymentModal({
        customerId: Number(btn.dataset.payCustomer),
        onSaved: () => app.reloadCurrentPage(),
      });
    });
  });

  container.querySelectorAll("[data-activity-type]").forEach((el) => {
    el.addEventListener("click", () => {
      if (el.dataset.activityType === "invoice") {
        openInvoiceReceiptModal(Number(el.dataset.activityId));
      } else {
        app.navigate("customer-detail", { id: Number(el.dataset.customerId) });
      }
    });
  });
}
