/**
 * Pantalla dedicada de Administracion de Usuarios y Roles (exclusiva del Desarrollador).
 */

import { usersApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { formatDate } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { openConfirmModal } from "../components/modal.js";
import { showToast } from "../components/toast.js";
import { openUserModal } from "../components/userModal.js";

export async function renderUsersPage(container, app) {
  if (!app.isDeveloper()) {
    app.navigate("dashboard");
    return;
  }

  app.setHeader("Usuarios y Roles", "Crea y administra las cuentas del local y del desarrollador");

  let users = [];
  const currentUser = app.getCurrentUser();

  try {
    const res = await usersApi.list();
    users = res.users || [];
  } catch (err) {
    showToast(err.message, "error");
    return;
  }

  const totalUsers = users.length;
  const devCount = users.filter((u) => u.role === "developer" && u.active).length;
  const localCount = users.filter((u) => u.role === "local" && u.active).length;
  const inactiveCount = users.filter((u) => !u.active).length;

  const rowsHtml = users
    .map((u) => {
      const isMe = currentUser && currentUser.id === u.id;
      const roleBadge =
        u.role === "developer"
          ? `<span class="badge badge-info">Desarrollador (Total)</span>`
          : `<span class="badge badge-paid">Local (Solo cartera)</span>`;
      const stateBadge = u.active
        ? `<span class="badge badge-paid">Activo</span>`
        : `<span class="badge badge-void">Desactivado</span>`;

      return `
        <tr>
          <td>
            <div style="font-weight:700;">
              ${escapeHtml(u.full_name)}
              ${isMe ? `<span class="badge badge-partial" style="margin-left:6px;">Sesion actual</span>` : ""}
            </div>
            <div style="font-size:12.5px; color:var(--text-muted);">@${escapeHtml(u.username)}</div>
          </td>
          <td>${roleBadge}</td>
          <td class="text-center">${stateBadge}</td>
          <td style="font-size:13px; color:var(--text-muted);">${escapeHtml(formatDate(u.created_at))}</td>
          <td class="text-right">
            <div style="display:inline-flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
              <button type="button" class="btn btn-secondary btn-sm" data-edit-user="${u.id}">
                ${icons.edit} Editar / Clave
              </button>
              ${
                !isMe
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-toggle-user="${u.id}">
                      ${u.active ? "Desactivar" : "Activar"}
                    </button>
                    <button type="button" class="btn btn-danger-soft btn-sm" data-del-user="${u.id}">
                      ${icons.trash}
                    </button>`
                  : ""
              }
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="summary-strip" style="grid-template-columns: repeat(4, minmax(0, 1fr));">
      <div class="summary-box">
        <span>Total usuarios</span>
        <strong class="tabular">${totalUsers}</strong>
      </div>
      <div class="summary-box">
        <span>Desarrolladores activos</span>
        <strong class="tabular" style="color:var(--info);">${devCount}</strong>
      </div>
      <div class="summary-box">
        <span>Usuarios del local activos</span>
        <strong class="tabular amount-paid">${localCount}</strong>
      </div>
      <div class="summary-box">
        <span>Cuentas desactivadas</span>
        <strong class="tabular amount-muted">${inactiveCount}</strong>
      </div>
    </div>

    <div class="toolbar">
      <div class="alert alert-info" style="flex:1; margin:0; padding:10px 14px;">
        <div>
          <strong>Permisos por rol:</strong>
          <strong>Local</strong> opera Dashboard, Clientes, Ventas, Facturas, Abonos y Productos.
          <strong>Desarrollador</strong> ademas gestiona Usuarios, Configuracion, Respaldos y anulaciones/eliminaciones.
        </div>
      </div>
      <button type="button" class="btn btn-primary" id="btnPageNewUser">
        ${icons.userPlus} Nuevo usuario
      </button>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Usuario</th>
              <th>Rol</th>
              <th class="text-center">Estado</th>
              <th>Creado</th>
              <th class="text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById("btnPageNewUser")?.addEventListener("click", () => {
    openUserModal({ onSaved: () => app.reloadCurrentPage() });
  });

  container.querySelectorAll("[data-edit-user]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = users.find((x) => x.id === Number(btn.dataset.editUser));
      if (!target) return;
      openUserModal({
        user: target,
        onSaved: async () => {
          await app.syncSettingsAndAuth();
          app.reloadCurrentPage();
        },
      });
    });
  });

  container.querySelectorAll("[data-toggle-user]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = users.find((x) => x.id === Number(btn.dataset.toggleUser));
      if (!target) return;
      try {
        await usersApi.update(target.id, { active: !target.active });
        showToast(
          target.active ? `Cuenta @${target.username} desactivada.` : `Cuenta @${target.username} reactivada.`,
          "success"
        );
        app.reloadCurrentPage();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  container.querySelectorAll("[data-del-user]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = users.find((x) => x.id === Number(btn.dataset.delUser));
      if (!target) return;
      openConfirmModal({
        title: "Eliminar usuario",
        message: `¿Seguro que deseas eliminar permanentemente la cuenta "${target.full_name}" (@${target.username})?`,
        confirmLabel: "Si, eliminar",
        danger: true,
        onConfirm: async () => {
          try {
            await usersApi.remove(target.id);
            showToast("Usuario eliminado correctamente.", "success");
            app.reloadCurrentPage();
          } catch (err) {
            showToast(err.message, "error");
          }
        },
      });
    });
  });
}
