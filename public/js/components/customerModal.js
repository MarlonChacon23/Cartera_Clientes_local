/**
 * Modal para crear o editar un cliente frecuente.
 */

import { customersApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { closeModal, openModal } from "./modal.js";
import { showToast } from "./toast.js";

export function openCustomerModal({ customer = null, onSaved } = {}) {
  const isEdit = Boolean(customer);

  openModal({
    title: isEdit ? "Editar cliente" : "Nuevo cliente frecuente",
    bodyHtml: `
      <form id="customerModalForm" class="form-grid">
        <div class="field full">
          <label for="custName">Nombre completo *</label>
          <input id="custName" class="input" type="text" required maxlength="120"
            placeholder="Ej. Villamarin Ruben" value="${escapeHtml(customer?.name || "")}" />
        </div>
        <div class="field">
          <label for="custIdent">Cedula / RUC</label>
          <input id="custIdent" class="input" type="text" maxlength="30"
            placeholder="Ej. 0502283328001" value="${escapeHtml(customer?.identification || "")}" />
          <span class="field-hint">Ayuda a reconocer al cliente al importar XML.</span>
        </div>
        <div class="field">
          <label for="custPhone">Telefono / WhatsApp</label>
          <input id="custPhone" class="input" type="text" maxlength="40"
            placeholder="Ej. 099 123 4567" value="${escapeHtml(customer?.phone || "")}" />
        </div>
        <div class="field">
          <label for="custLimit">Tope de credito sugerido (opcional)</label>
          <input id="custLimit" class="input" type="number" min="0" step="0.01"
            placeholder="0 = sin limite" value="${customer?.credit_limit ? escapeHtml(customer.credit_limit) : ""}" />
          <span class="field-hint">Te avisaremos si supera este monto.</span>
        </div>
        <div class="field">
          <label for="custAddress">Direccion o sector</label>
          <input id="custAddress" class="input" type="text" maxlength="200"
            placeholder="Ej. San Marcos" value="${escapeHtml(customer?.address || "")}" />
        </div>
        <div class="field full">
          <label for="custNotes">Notas del cliente (mascotas, preferencias)</label>
          <textarea id="custNotes" class="textarea" maxlength="400"
            placeholder="Ej. Tiene 2 perros grandes, suele llevar bulto de 20kg cada quincena">${escapeHtml(customer?.notes || "")}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="custCancelBtn">Cancelar</button>
      <button type="submit" form="customerModalForm" class="btn btn-primary" id="custSaveBtn">
        ${isEdit ? "Guardar cambios" : "Guardar cliente"}
      </button>
    `,
    onMount: () => {
      document.getElementById("custCancelBtn")?.addEventListener("click", closeModal);
      document.getElementById("custName")?.focus();

      document.getElementById("customerModalForm")?.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const saveBtn = document.getElementById("custSaveBtn");
        saveBtn.disabled = true;

        const payload = {
          name: document.getElementById("custName").value.trim(),
          identification: document.getElementById("custIdent").value.trim(),
          phone: document.getElementById("custPhone").value.trim(),
          address: document.getElementById("custAddress").value.trim(),
          notes: document.getElementById("custNotes").value.trim(),
          credit_limit: Number(document.getElementById("custLimit").value || 0),
        };

        try {
          const res = isEdit
            ? await customersApi.update(customer.id, payload)
            : await customersApi.create(payload);
          showToast(isEdit ? "Datos del cliente actualizados." : "Cliente registrado correctamente.", "success");
          closeModal();
          if (onSaved) onSaved(res.customer);
        } catch (err) {
          showToast(err.message, "error");
          saveBtn.disabled = false;
        }
      });
    },
  });
}
