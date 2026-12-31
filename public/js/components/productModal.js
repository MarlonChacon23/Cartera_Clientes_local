/**
 * Modal para crear o editar un producto del catalogo de comida de animales.
 */

import { productsApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { closeModal, openModal } from "./modal.js";
import { showToast } from "./toast.js";

const CATEGORIES = [
  "Ganado / Vacunos",
  "Cerdos",
  "Aves / Pollos",
  "Granos / Maiz",
  "Perros / Gatos",
  "Suplementos / Otros",
];
const UNITS = ["Saco", "Bulto", "Kg", "Lb", "Bolsa", "Paquete", "Unidad"];

export function openProductModal({ product = null, onSaved } = {}) {
  const isEdit = Boolean(product);
  const currentCat = product?.category || "Ganado / Vacunos";
  const currentUnit = product?.unit || "Saco";

  openModal({
    title: isEdit ? "Editar producto" : "Nuevo producto del catalogo",
    bodyHtml: `
      <form id="productModalForm" class="form-grid">
        <div class="field full">
          <label for="prodName">Nombre del producto *</label>
          <input id="prodName" class="input" type="text" required maxlength="140"
            placeholder="Ej. Nutril Vacuno Leche 14% Pelet 40 kg" value="${escapeHtml(product?.name || "")}" />
        </div>
        <div class="field">
          <label for="prodCode">Codigo (opcional)</label>
          <input id="prodCode" class="input" type="text" maxlength="40"
            placeholder="Ej. PT00000024" value="${escapeHtml(product?.code || "")}" />
        </div>
        <div class="field">
          <label for="prodCategory">Categoria</label>
          <select id="prodCategory" class="select">
            ${CATEGORIES.map(
              (c) => `<option value="${escapeHtml(c)}" ${c === currentCat ? "selected" : ""}>${escapeHtml(c)}</option>`
            ).join("")}
          </select>
        </div>
        <div class="field">
          <label for="prodUnit">Presentacion / Unidad *</label>
          <input id="prodUnit" class="input" list="unitSuggestions" required maxlength="40"
            value="${escapeHtml(currentUnit)}" placeholder="Ej. Saco, Bulto, Kg, Lb" />
          <datalist id="unitSuggestions">
            ${UNITS.map((u) => `<option value="${escapeHtml(u)}"></option>`).join("")}
          </datalist>
        </div>
        <div class="field">
          <label for="prodPrice">Precio de venta *</label>
          <input id="prodPrice" class="input" type="number" min="0" step="0.01" required
            placeholder="0.00" value="${product ? escapeHtml(product.price) : ""}" />
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="prodCancelBtn">Cancelar</button>
      <button type="submit" form="productModalForm" class="btn btn-primary" id="prodSaveBtn">
        ${isEdit ? "Guardar cambios" : "Agregar al catalogo"}
      </button>
    `,
    onMount: () => {
      document.getElementById("prodCancelBtn")?.addEventListener("click", closeModal);
      document.getElementById("prodName")?.focus();

      document.getElementById("productModalForm")?.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const saveBtn = document.getElementById("prodSaveBtn");
        saveBtn.disabled = true;

        const payload = {
          code: document.getElementById("prodCode").value.trim(),
          name: document.getElementById("prodName").value.trim(),
          category: document.getElementById("prodCategory").value,
          unit: document.getElementById("prodUnit").value.trim(),
          price: Number(document.getElementById("prodPrice").value || 0),
        };

        try {
          const res = isEdit
            ? await productsApi.update(product.id, payload)
            : await productsApi.create(payload);
          showToast(isEdit ? "Producto actualizado." : "Producto guardado en el catalogo.", "success");
          closeModal();
          if (onSaved) onSaved(res.product);
        } catch (err) {
          showToast(err.message, "error");
          saveBtn.disabled = false;
        }
      });
    },
  });
}
