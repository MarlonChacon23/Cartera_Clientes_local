/**
 * Pantalla de Nueva Venta / Factura (Catalogo con clic rapido + producto al vuelo + abono inicial opcional).
 */

import { customersApi, invoicesApi, productsApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { formatMoney, todayInputDate } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { openCustomerModal } from "../components/customerModal.js";
import { openInvoiceReceiptModal } from "../components/receiptModal.js";
import { showToast } from "../components/toast.js";
import { openXmlImportModal } from "../components/xmlImportModal.js";

const CATEGORIES = [
  "Todas",
  "Ganado / Vacunos",
  "Cerdos",
  "Aves / Pollos",
  "Granos / Maiz",
  "Perros / Gatos",
  "Suplementos / Otros",
];
const METHODS = ["Efectivo", "Transferencia", "Tarjeta", "Otro"];

export async function renderNewInvoicePage(container, app, params = {}) {
  app.setHeader("Nueva Venta / Factura", "Agrega productos del catalogo o escribe un producto rapido");

  let customers = [];
  let products = [];
  let selectedCustomerId = params.customerId ? Number(params.customerId) : null;
  let catalogSearch = "";
  let catalogCategory = "Todas";
  let cart = [];

  try {
    const [cRes, pRes] = await Promise.all([customersApi.list(), productsApi.list()]);
    customers = cRes.customers || [];
    products = pRes.products || [];
    if (!selectedCustomerId && customers.length > 0) {
      selectedCustomerId = customers[0].id;
    }
  } catch (err) {
    showToast(err.message, "error");
    return;
  }

  function calcTotal() {
    return cart.reduce((acc, it) => acc + Math.round(it.quantity * it.unit_price * 100) / 100, 0);
  }

  function addCatalogProduct(prod) {
    const existing = cart.find((line) => line.product_id === prod.id && line.unit_price === prod.price);
    if (existing) {
      existing.quantity = Number((existing.quantity + 1).toFixed(2));
    } else {
      cart.push({
        product_id: prod.id,
        description: prod.name,
        unit: prod.unit,
        quantity: 1,
        unit_price: Number(prod.price),
        save_to_catalog: false,
      });
    }
    renderCartSection();
  }

  function renderCatalogGrid() {
    const grid = document.getElementById("invoiceCatalogGrid");
    if (!grid) return;

    const q = catalogSearch.trim().toLowerCase();
    const filtered = products.filter((p) => {
      if (catalogCategory !== "Todas" && p.category !== catalogCategory) return false;
      if (q && !`${p.name} ${p.unit} ${p.category}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div style="grid-column:1/-1; text-align:center; padding:22px; color:var(--text-muted); font-size:13.5px;">
          ${products.length === 0 ? "Tu catalogo esta vacio. Usa 'Agregar producto rapido' abajo y marca 'Guardar en catalogo'." : "No hay productos que coincidan con la busqueda."}
        </div>
      `;
      return;
    }

    grid.innerHTML = filtered
      .map(
        (p) => `
        <button type="button" class="product-chip" data-add-prod="${p.id}">
          <strong>${escapeHtml(p.name)}</strong>
          <span>${escapeHtml(p.category)} · ${escapeHtml(p.unit)}</span>
          <div class="chip-price tabular">${escapeHtml(formatMoney(p.price))}</div>
        </button>
      `
      )
      .join("");

    grid.querySelectorAll("[data-add-prod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prod = products.find((x) => x.id === Number(btn.dataset.addProd));
        if (prod) addCatalogProduct(prod);
      });
    });
  }

  function renderCartSection() {
    const listEl = document.getElementById("invoiceCartLines");
    const totalEl = document.getElementById("invoiceTotalDisplay");
    const creditEl = document.getElementById("invoiceCreditDisplay");
    const saveBtn = document.getElementById("saveInvoiceBtn");
    const initPayInput = document.getElementById("invInitialPayment");

    if (!listEl) return;

    if (cart.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="padding:26px 12px;">
          <p style="margin:0;">Haz clic en cualquier producto del catalogo o agrega uno rapido para armar la cuenta.</p>
        </div>
      `;
    } else {
      listEl.innerHTML = cart
        .map((line, idx) => {
          const sub = Math.round(line.quantity * line.unit_price * 100) / 100;
          return `
            <div class="cart-line">
              <div style="min-width:0;">
                <strong style="display:block; font-size:13.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(line.description)}">
                  ${escapeHtml(line.description)}
                </strong>
                <span style="font-size:12px; color:var(--text-muted);">${escapeHtml(line.unit)}</span>
              </div>
              <input class="input tabular" style="padding:6px 8px;" type="number" min="0.01" step="0.01"
                value="${line.quantity}" data-line-qty="${idx}" aria-label="Cantidad" />
              <input class="input tabular" style="padding:6px 8px;" type="number" min="0.01" step="0.01"
                value="${line.unit_price}" data-line-price="${idx}" aria-label="Precio" />
              <div class="text-right tabular" style="font-weight:700; font-size:13.5px;">${escapeHtml(formatMoney(sub))}</div>
              <button type="button" class="icon-btn" style="width:30px; height:30px;" data-remove-line="${idx}" aria-label="Quitar">
                ${icons.close}
              </button>
            </div>
          `;
        })
        .join("");

      listEl.querySelectorAll("[data-line-qty]").forEach((inp) => {
        inp.addEventListener("change", () => {
          const idx = Number(inp.dataset.lineQty);
          const val = Number(inp.value);
          cart[idx].quantity = val > 0 ? val : 1;
          renderCartSection();
        });
      });

      listEl.querySelectorAll("[data-line-price]").forEach((inp) => {
        inp.addEventListener("change", () => {
          const idx = Number(inp.dataset.linePrice);
          const val = Number(inp.value);
          cart[idx].unit_price = val > 0 ? val : 0.01;
          renderCartSection();
        });
      });

      listEl.querySelectorAll("[data-remove-line]").forEach((btn) => {
        btn.addEventListener("click", () => {
          cart.splice(Number(btn.dataset.removeLine), 1);
          renderCartSection();
        });
      });
    }

    const total = calcTotal();
    const initPay = Math.max(0, Number(initPayInput?.value || 0));
    const remaining = Math.max(0, Math.round((total - initPay) * 100) / 100);

    if (totalEl) totalEl.textContent = formatMoney(total);
    if (creditEl) creditEl.textContent = formatMoney(remaining);
    if (saveBtn) saveBtn.disabled = cart.length === 0 || !selectedCustomerId;
  }

  function renderCustomerDropdown() {
    const sel = document.getElementById("invCustomerSelect");
    if (!sel) return;
    if (customers.length === 0) {
      sel.innerHTML = `<option value="">— Primero crea un cliente —</option>`;
      selectedCustomerId = null;
      return;
    }
    sel.innerHTML = customers
      .map(
        (c) => `
        <option value="${c.id}" ${c.id === Number(selectedCustomerId) ? "selected" : ""}>
          ${escapeHtml(c.name)}${c.balance > 0 ? ` (Debe ${escapeHtml(formatMoney(c.balance))})` : " (Al dia)"}
        </option>
      `
      )
      .join("");
  }

  container.innerHTML = `
    <div class="xml-banner-card">
      <div>
        <strong>Carga la factura electronica en el sistema</strong>
        <span>Sube el archivo <strong>.xml</strong> Para cargar automaticamente los datos de la factura.</span>
      </div>
      <button type="button" class="btn btn-primary" id="btnNewInvImportXml">
        ${icons.upload} Importar factura XML
      </button>
    </div>

    <div class="invoice-builder">
      <!-- Columna izquierda: Seleccion de cliente y productos -->
      <div style="display:flex; flex-direction:column; gap:18px;">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">1. Datos del cliente y fecha</h2>
          </div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field">
                <label for="invCustomerSelect">Cliente *</label>
                <div style="display:flex; gap:8px;">
                  <select id="invCustomerSelect" class="select"></select>
                  <button type="button" class="btn btn-secondary btn-sm" id="invQuickNewCustBtn" title="Crear cliente nuevo">
                    ${icons.plus} Nuevo
                  </button>
                </div>
              </div>
              <div class="field">
                <label for="invDateInput">Fecha de la venta</label>
                <input id="invDateInput" class="input" type="date" value="${todayInputDate()}" />
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">2. Agregar productos</h2>
          </div>
          <div class="card-body">
            <div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:12px;">
              <div class="search-box">
                ${icons.search}
                <input id="invCatalogSearch" class="input" type="search" placeholder="Buscar producto del catalogo..." />
              </div>
            </div>

            <div class="filter-pills" id="invCatalogCategories" style="margin-bottom:12px;">
              ${CATEGORIES.map(
    (c) => `<button type="button" class="pill-btn ${c === "Todas" ? "active" : ""}" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
  ).join("")}
            </div>

            <div id="invoiceCatalogGrid" class="catalog-picker-list"></div>

            <!-- Producto rapido al vuelo -->
            <div class="quick-add-box">
              <div style="font-size:13.5px; font-weight:700; margin-bottom:10px;">
                ¿Producto fuera del catalogo o venta suelta? Agregalo rapido aqui:
              </div>
              <form id="quickProductForm">
                <div class="quick-add-grid">
                  <div class="field">
                    <label for="qProdName">Producto *</label>
                    <input id="qProdName" class="input" type="text" placeholder="Ej. Comida perro suelta" required maxlength="140" />
                  </div>
                  <div class="field">
                    <label for="qProdUnit">Unidad</label>
                    <input id="qProdUnit" class="input" type="text" value="Lb" maxlength="40" />
                  </div>
                  <div class="field">
                    <label for="qProdQty">Cant. *</label>
                    <input id="qProdQty" class="input tabular" type="number" min="0.01" step="0.01" value="1" required />
                  </div>
                  <div class="field">
                    <label for="qProdPrice">Precio *</label>
                    <input id="qProdPrice" class="input tabular" type="number" min="0.01" step="0.01" placeholder="0.00" required />
                  </div>
                  <button type="submit" class="btn btn-primary" style="height:41px;">Agregar</button>
                </div>
                <label style="display:inline-flex; align-items:center; gap:7px; margin-top:10px; font-size:13px; color:var(--text-secondary); cursor:pointer;">
                  <input id="qSaveToCatalog" type="checkbox" />
                  Guardar tambien este producto en mi catalogo para proximas ventas
                </label>
              </form>
            </div>
          </div>
        </div>
      </div>

      <!-- Columna derecha: Cuenta / resumen de la factura -->
      <div class="card" style="position:sticky; top:92px;">
        <div class="card-header">
          <h2 class="card-title">3. Resumen de la factura</h2>
        </div>
        <div class="card-body">
          <div style="display:grid; grid-template-columns:1fr 86px 104px 96px 34px; gap:8px; font-size:11.5px; font-weight:700; color:var(--text-muted); text-transform:uppercase; padding-bottom:6px; border-bottom:1px solid var(--border);">
            <span>Producto</span>
            <span>Cant.</span>
            <span>Precio</span>
            <span class="text-right">Subtotal</span>
            <span></span>
          </div>

          <div id="invoiceCartLines"></div>

          <div class="invoice-total-box">
            <div class="total-row">
              <span>Total de esta factura</span>
              <strong id="invoiceTotalDisplay" class="tabular" style="font-size:18px;">${escapeHtml(formatMoney(0))}</strong>
            </div>

            <div class="form-grid" style="margin-top:12px;">
              <div class="field">
                <label for="invInitialPayment">¿Deja algun abono hoy?</label>
                <input id="invInitialPayment" class="input tabular" type="number" min="0" step="0.01" value="0" />
                <div style="display:flex; gap:6px; margin-top:4px;">
                  <button type="button" class="pill-btn" style="padding:4px 9px; font-size:12px;" id="btnAllCredit">Todo fiado</button>
                  <button type="button" class="pill-btn" style="padding:4px 9px; font-size:12px;" id="btnAllCash">De contado</button>
                </div>
              </div>
              <div class="field">
                <label for="invPayMethod">Forma de pago</label>
                <select id="invPayMethod" class="select">
                  ${METHODS.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("")}
                </select>
              </div>
            </div>

            <div class="total-row grand">
              <span>Queda a la cuenta (fiado)</span>
              <span id="invoiceCreditDisplay" class="tabular amount-debt">${escapeHtml(formatMoney(0))}</span>
            </div>
          </div>

          <div class="field" style="margin-top:12px;">
            <label for="invNotes">Nota opcional</label>
            <input id="invNotes" class="input" type="text" maxlength="300" placeholder="Ej. Retiro su hijo, paga el sabado" />
          </div>

          <button type="button" id="saveInvoiceBtn" class="btn btn-primary btn-lg btn-block" style="margin-top:16px;" disabled>
            Guardar factura y sumar a cuenta
          </button>
        </div>
      </div>
    </div>
  `;

  renderCustomerDropdown();
  renderCatalogGrid();
  renderCartSection();

  document.getElementById("btnNewInvImportXml")?.addEventListener("click", () => {
    openXmlImportModal({
      onImported: (inv) => app.navigate("customer-detail", { id: inv.customer_id }),
    });
  });

  document.getElementById("invCustomerSelect")?.addEventListener("change", (ev) => {
    selectedCustomerId = Number(ev.target.value) || null;
    renderCartSection();
  });

  document.getElementById("invQuickNewCustBtn")?.addEventListener("click", () => {
    openCustomerModal({
      onSaved: async (newCust) => {
        const cRes = await customersApi.list();
        customers = cRes.customers || [];
        selectedCustomerId = newCust.id;
        renderCustomerDropdown();
        renderCartSection();
      },
    });
  });

  document.getElementById("invCatalogSearch")?.addEventListener("input", (ev) => {
    catalogSearch = ev.target.value;
    renderCatalogGrid();
  });

  document.querySelectorAll("#invCatalogCategories .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#invCatalogCategories .pill-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      catalogCategory = btn.dataset.cat;
      renderCatalogGrid();
    });
  });

  document.getElementById("quickProductForm")?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const desc = document.getElementById("qProdName").value.trim();
    const unit = document.getElementById("qProdUnit").value.trim() || "Unidad";
    const qty = Number(document.getElementById("qProdQty").value);
    const price = Number(document.getElementById("qProdPrice").value);
    const saveToCatalog = document.getElementById("qSaveToCatalog").checked;

    if (!desc || qty <= 0 || price <= 0) {
      showToast("Completa nombre, cantidad y precio validos.", "error");
      return;
    }

    cart.push({
      product_id: null,
      description: desc,
      unit,
      quantity: qty,
      unit_price: price,
      save_to_catalog: saveToCatalog,
      category: catalogCategory !== "Todas" ? catalogCategory : "Suplementos / Otros",
    });

    document.getElementById("qProdName").value = "";
    document.getElementById("qProdQty").value = "1";
    document.getElementById("qProdPrice").value = "";
    document.getElementById("qSaveToCatalog").checked = false;
    document.getElementById("qProdName").focus();
    renderCartSection();
  });

  document.getElementById("invInitialPayment")?.addEventListener("input", renderCartSection);

  document.getElementById("btnAllCredit")?.addEventListener("click", () => {
    document.getElementById("invInitialPayment").value = "0";
    renderCartSection();
  });

  document.getElementById("btnAllCash")?.addEventListener("click", () => {
    document.getElementById("invInitialPayment").value = calcTotal().toFixed(2);
    renderCartSection();
  });

  document.getElementById("saveInvoiceBtn")?.addEventListener("click", async () => {
    const btn = document.getElementById("saveInvoiceBtn");
    if (!selectedCustomerId) {
      showToast("Selecciona o crea un cliente primero.", "error");
      return;
    }
    if (cart.length === 0) {
      showToast("Agrega al menos un producto a la factura.", "error");
      return;
    }

    btn.disabled = true;
    const payload = {
      customer_id: selectedCustomerId,
      date: document.getElementById("invDateInput").value,
      notes: document.getElementById("invNotes").value.trim(),
      initial_payment: Number(document.getElementById("invInitialPayment").value || 0),
      payment_method: document.getElementById("invPayMethod").value,
      items: cart,
    };

    try {
      const res = await invoicesApi.create(payload);
      showToast(`Factura ${res.invoice.invoice_number} guardada correctamente.`, "success");
      app.navigate("customer-detail", { id: selectedCustomerId });
      openInvoiceReceiptModal(res.invoice.id);
    } catch (err) {
      showToast(err.message, "error");
      btn.disabled = false;
    }
  });
}
