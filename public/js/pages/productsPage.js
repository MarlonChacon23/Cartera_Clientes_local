/**
 * Pantalla de Catalogo de Productos de Comida de Animales.
 */

import { productsApi } from "../api/endpoints.js";
import { debounce, escapeHtml } from "../utils/dom.js";
import { formatMoney } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { openConfirmModal } from "../components/modal.js";
import { openProductModal } from "../components/productModal.js";
import { showToast } from "../components/toast.js";

const CATEGORIES = [
  "Todas",
  "Ganado / Vacunos",
  "Cerdos",
  "Aves / Pollos",
  "Granos / Maiz",
  "Perros / Gatos",
  "Suplementos / Otros",
];

export async function renderProductsPage(container, app) {
  app.setHeader("Catalogo de Productos", "Guarda tus alimentos y precios para facturar en segundos");

  let search = "";
  let category = "Todas";

  container.innerHTML = `
    <div class="toolbar">
      <div class="search-box">
        ${icons.search}
        <input id="prodSearchInput" class="input" type="search" placeholder="Buscar producto o presentacion..." />
      </div>
      <div class="filter-pills" id="prodCatPills">
        ${CATEGORIES.map(
          (c) => `<button type="button" class="pill-btn ${c === "Todas" ? "active" : ""}" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
        ).join("")}
      </div>
      <button type="button" class="btn btn-primary" id="newProductBtn">${icons.plus} Nuevo producto</button>
    </div>

    <div class="card">
      <div id="productsTableContainer"></div>
    </div>
  `;

  async function loadTable() {
    const target = document.getElementById("productsTableContainer");
    if (!target) return;

    let products = [];
    try {
      const res = await productsApi.list({ search, category });
      products = res.products || [];
    } catch (err) {
      showToast(err.message, "error");
      return;
    }

    if (products.length === 0) {
      target.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${icons.package}</div>
          <h3>${search || category !== "Todas" ? "Sin resultados" : "Tu catalogo aun esta vacio"}</h3>
          <p>Agrega tus bultos, comidas por kilo/libra y snacks para seleccionarlos con un clic al vender.</p>
          ${!search ? `<button type="button" class="btn btn-primary" id="emptyNewProdBtn">${icons.plus} Agregar primer producto</button>` : ""}
        </div>
      `;
      document.getElementById("emptyNewProdBtn")?.addEventListener("click", () => {
        openProductModal({ onSaved: loadTable });
      });
      return;
    }

    target.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Producto</th>
              <th>Categoria</th>
              <th>Presentacion</th>
              <th class="text-right">Precio</th>
              <th class="text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${products
              .map(
                (p) => `
              <tr>
                <td>
                  <strong>${escapeHtml(p.name)}</strong>
                  ${p.code ? `<div style="font-size:11.5px; color:var(--text-muted);">Cod: ${escapeHtml(p.code)}</div>` : ""}
                </td>
                <td><span class="badge badge-info">${escapeHtml(p.category)}</span></td>
                <td>${escapeHtml(p.unit)}</td>
                <td class="text-right tabular" style="font-weight:700;">${escapeHtml(formatMoney(p.price))}</td>
                <td class="text-right">
                  <div style="display:inline-flex; gap:6px;">
                    <button type="button" class="btn btn-secondary btn-sm" data-edit-prod="${p.id}">Editar</button>
                    ${
                      app.isDeveloper()
                        ? `<button type="button" class="btn btn-danger-soft btn-sm" data-del-prod="${p.id}">Quitar</button>`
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

    target.querySelectorAll("[data-edit-prod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prod = products.find((x) => x.id === Number(btn.dataset.editProd));
        if (prod) openProductModal({ product: prod, onSaved: loadTable });
      });
    });

    target.querySelectorAll("[data-del-prod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prod = products.find((x) => x.id === Number(btn.dataset.delProd));
        if (!prod) return;
        openConfirmModal({
          title: "Quitar producto",
          message: `¿Seguro que deseas quitar "${prod.name}" del catalogo? Las facturas antiguas conservaran su historial intacto.`,
          confirmLabel: "Si, quitar",
          danger: true,
          onConfirm: async () => {
            try {
              await productsApi.remove(prod.id);
              showToast("Producto retirado del catalogo.", "success");
              await loadTable();
            } catch (err) {
              showToast(err.message, "error");
            }
          },
        });
      });
    });
  }

  document.getElementById("prodSearchInput")?.addEventListener(
    "input",
    debounce((ev) => {
      search = ev.target.value;
      loadTable();
    }, 200)
  );

  document.querySelectorAll("#prodCatPills .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#prodCatPills .pill-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      category = btn.dataset.cat;
      loadTable();
    });
  });

  document.getElementById("newProductBtn")?.addEventListener("click", () => {
    openProductModal({ onSaved: loadTable });
  });

  await loadTable();
}
