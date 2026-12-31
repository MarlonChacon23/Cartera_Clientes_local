/**
 * Pantalla de Configuracion del Local, Moneda y Copias de Seguridad (exclusiva del Desarrollador).
 */

import { settingsApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { setAppSettings } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { showToast } from "../components/toast.js";

export async function renderSettingsPage(container, app) {
  if (!app.isDeveloper()) {
    app.navigate("dashboard");
    return;
  }

  app.setHeader("Configuracion", "Datos del local, formato de moneda y copias de seguridad");

  let settings;
  try {
    const res = await settingsApi.get();
    settings = res.settings;
  } catch (err) {
    showToast(err.message, "error");
    return;
  }

  container.innerHTML = `
    <div class="settings-grid">
      <!-- Datos del negocio -->
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Datos de tu local y moneda</h2>
        </div>
        <div class="card-body">
          <form id="settingsBusinessForm" class="form-grid">
            <div class="field full">
              <label for="setBizName">Nombre del local *</label>
              <input id="setBizName" class="input" type="text" required maxlength="120" value="${escapeHtml(settings.business_name)}" />
            </div>
            <div class="field">
              <label for="setBizPhone">Telefono / WhatsApp del local</label>
              <input id="setBizPhone" class="input" type="text" maxlength="40" value="${escapeHtml(settings.business_phone)}" />
            </div>
            <div class="field">
              <label for="setBizAddress">Direccion</label>
              <input id="setBizAddress" class="input" type="text" maxlength="200" value="${escapeHtml(settings.business_address)}" />
            </div>
            <div class="field">
              <label for="setCurrencySym">Simbolo de moneda *</label>
              <input id="setCurrencySym" class="input" type="text" required maxlength="10" value="${escapeHtml(settings.currency_symbol)}" placeholder="Ej. $, S/, COP" />
            </div>
            <div class="field">
              <label for="setCurrencyDec">Decimales en precios</label>
              <select id="setCurrencyDec" class="select">
                <option value="2" ${settings.currency_decimals === 2 ? "selected" : ""}>2 decimales (ej. 15.50)</option>
                <option value="0" ${settings.currency_decimals === 0 ? "selected" : ""}>Sin decimales (ej. 15.000)</option>
              </select>
            </div>
            <div class="field full">
              <label for="setReceiptFooter">Mensaje al final de recibos y WhatsApp</label>
              <input id="setReceiptFooter" class="input" type="text" maxlength="240" value="${escapeHtml(settings.receipt_footer)}" />
            </div>
            <div class="field full" style="margin-top:6px;">
              <button type="submit" id="saveSettingsBtn" class="btn btn-primary">Guardar configuracion</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Columna derecha: Respaldos + Acceso rapido a Usuarios -->
      <div style="display:flex; flex-direction:column; gap:20px;">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title" style="display:flex; align-items:center; gap:8px;">
              ${icons.download} Copia de seguridad (SQLite)
            </h2>
          </div>
          <div class="card-body">
            <p style="margin:0 0 14px; font-size:13.5px; color:var(--text-secondary);">
              Toda la cartera y usuarios viven en un solo archivo <code>data/cartera.sqlite</code>. Solo el rol <strong>Desarrollador</strong> puede descargar respaldos completos.
            </p>
            <a href="${settingsApi.backupUrl}" class="btn btn-success btn-block" download>
              ${icons.download} Descargar copia de seguridad ahora
            </a>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title" style="display:flex; align-items:center; gap:8px;">
              ${icons.shield} Cuentas y permisos
            </h2>
          </div>
          <div class="card-body">
            <p style="margin:0 0 14px; font-size:13.5px; color:var(--text-secondary);">
              Crea cuentas para el personal del local, cambia claves o desactiva accesos desde el modulo dedicado de usuarios.
            </p>
            <button type="button" class="btn btn-secondary btn-block" id="goToUsersBtn">
              ${icons.userPlus} Ir a Usuarios y Roles
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById("goToUsersBtn")?.addEventListener("click", () => app.navigate("users"));

  document.getElementById("settingsBusinessForm")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById("saveSettingsBtn");
    btn.disabled = true;
    try {
      const res = await settingsApi.update({
        business_name: document.getElementById("setBizName").value.trim(),
        business_phone: document.getElementById("setBizPhone").value.trim(),
        business_address: document.getElementById("setBizAddress").value.trim(),
        currency_symbol: document.getElementById("setCurrencySym").value.trim(),
        currency_decimals: Number(document.getElementById("setCurrencyDec").value),
        receipt_footer: document.getElementById("setReceiptFooter").value.trim(),
      });
      setAppSettings(res.settings);
      app.refreshChrome();
      showToast("Configuracion guardada correctamente.", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });
}
