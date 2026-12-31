/**
 * Modal de creacion y edicion de usuarios y roles (solo accesible para el Desarrollador).
 */

import { usersApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { closeModal, openModal } from "./modal.js";
import { showToast } from "./toast.js";

export function openUserModal({ user = null, onSaved } = {}) {
  const isEdit = Boolean(user);
  const currentRole = user?.role || "local";
  const isActive = user ? Boolean(user.active) : true;

  openModal({
    title: isEdit ? "Editar usuario" : "Nuevo usuario del sistema",
    bodyHtml: `
      <form id="userModalForm" class="form-grid">
        <div class="field full">
          <label for="uFullName">Nombre visible *</label>
          <input id="uFullName" class="input" type="text" required maxlength="80"
            placeholder="Ej. Mostrador Tienda Nutril o Cajero 1" value="${escapeHtml(user?.full_name || "")}" />
        </div>
        <div class="field">
          <label for="uUsername">Usuario para iniciar sesion *</label>
          <input id="uUsername" class="input" type="text" required maxlength="40"
            placeholder="Ej. local, caja, marlon" value="${escapeHtml(user?.username || "")}" />
          <span class="field-hint">Sin espacios.</span>
        </div>
        <div class="field">
          <label for="uRole">Rol y nivel de acceso *</label>
          <select id="uRole" class="select">
            <option value="local" ${currentRole === "local" ? "selected" : ""}>Local (Solo sistema de cartera)</option>
            <option value="developer" ${currentRole === "developer" ? "selected" : ""}>Desarrollador (Acceso completo)</option>
          </select>
        </div>
        <div class="field full">
          <label for="uPassword">${isEdit ? "Nueva clave / PIN (dejar vacio para mantener la actual)" : "Clave o PIN de acceso (minimo 4 caracteres) *"}</label>
          <input id="uPassword" class="input" type="password" maxlength="64" ${isEdit ? "" : "required minlength='4'"}
            autocomplete="new-password" placeholder="Ej. 2468 o una clave segura" />
        </div>
        ${
          isEdit
            ? `
          <div class="field full">
            <label style="display:inline-flex; align-items:center; gap:8px; cursor:pointer; color:var(--text-main);">
              <input id="uActive" type="checkbox" ${isActive ? "checked" : ""} />
              Cuenta activa (puede iniciar sesion)
            </label>
          </div>
        `
            : ""
        }
        <div class="field full">
          <div class="alert alert-info" style="font-size:12.5px;">
            <div>
              <strong>Local:</strong> opera Dashboard, Clientes, Nueva Venta, Facturas, Abonos y Productos. No accede a Configuracion, Usuarios, Respaldos ni anulaciones/eliminaciones.<br/>
              <strong>Desarrollador:</strong> control total del sistema.
            </div>
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="userModalCancelBtn">Cancelar</button>
      <button type="submit" form="userModalForm" class="btn btn-primary" id="userModalSaveBtn">
        ${isEdit ? "Guardar cambios" : "Crear usuario"}
      </button>
    `,
    onMount: () => {
      document.getElementById("userModalCancelBtn")?.addEventListener("click", closeModal);
      document.getElementById("uFullName")?.focus();

      document.getElementById("userModalForm")?.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const btn = document.getElementById("userModalSaveBtn");
        btn.disabled = true;

        const payload = {
          full_name: document.getElementById("uFullName").value.trim(),
          username: document.getElementById("uUsername").value.trim(),
          role: document.getElementById("uRole").value,
          password: document.getElementById("uPassword").value.trim(),
        };
        if (isEdit) {
          payload.active = document.getElementById("uActive").checked;
        }

        try {
          const res = isEdit
            ? await usersApi.update(user.id, payload)
            : await usersApi.create(payload);
          showToast(isEdit ? "Usuario actualizado." : "Usuario creado correctamente.", "success");
          closeModal();
          if (onSaved) onSaved(res.user);
        } catch (err) {
          showToast(err.message, "error");
          btn.disabled = false;
        }
      });
    },
  });
}
