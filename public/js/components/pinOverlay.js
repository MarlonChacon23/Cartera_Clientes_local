/**
 * Pantalla de Acceso seguro (SOLO Iniciar sesion; nunca permite crear administradores desde el navegador).
 * Si la base de datos no tiene usuarios inicializados, muestra un bloqueo seguro indicando
 * que el desarrollador debe activar las cuentas desde consola (administrar.py).
 */

import { authApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { icons } from "../utils/icons.js";

export function hidePinOverlay() {
  const root = document.getElementById("pinOverlayRoot");
  if (root) root.innerHTML = "";
}

export function showAuthScreen({
  businessName = "Tienda de Mascotas",
  initialized = true,
  onAuthenticated,
}) {
  const root = document.getElementById("pinOverlayRoot");
  if (!root) return;

  const rightPanelHtml = !initialized
    ? `
      <div class="auth-badge-pill">Activacion requerida</div>
      <h2 class="auth-heading">Sistema pendiente de activacion</h2>
      <p class="auth-desc">
        Por seguridad, las cuentas de acceso no se crean desde el navegador. El administrador / desarrollador debe inicializar los accesos en este equipo.
      </p>
      <div class="alert alert-warning" style="margin-bottom:16px;">
        <div>
          <strong>Solo para el Desarrollador:</strong><br/>
          Ejecuta en terminal <code>python administrar.py</code> para crear tu cuenta <strong>Desarrollador</strong> y la cuenta del <strong>Local</strong>, y luego presiona el boton de abajo.
        </div>
      </div>
      <button type="button" id="authRetryStatusBtn" class="btn btn-primary btn-lg btn-block">
        Ya active las cuentas — Recargar
      </button>
    `
    : `
      <div class="auth-badge-pill">Acceso</div>
      <h2 class="auth-heading">Iniciar sesion</h2>
      <p class="auth-desc">
         <strong>${escapeHtml(businessName)}</strong>.
      </p>
      <form id="authLoginForm" class="auth-form">
        <div class="field">
          <label for="authLoginUser">Usuario *</label>
          <input id="authLoginUser" class="input" type="text" required maxlength="40"
            placeholder="Ingresa tu usuario" autocomplete="username" />
        </div>
        <div class="field">
          <label for="authLoginPass">Clave o PIN *</label>
          <div class="password-field">
            <input id="authLoginPass" class="input" type="password" required maxlength="64"
              autocomplete="current-password" placeholder="Ingresa tu clave o PIN" />
            <button type="button" class="icon-btn password-toggle" data-toggle-pass="authLoginPass" aria-label="Mostrar clave">
              ${icons.eye}
            </button>
          </div>
        </div>
        <div id="authErrorMsg" class="auth-error"></div>
        <button type="submit" id="authSubmitBtn" class="btn btn-primary btn-lg btn-block">
          Entrar al sistema
        </button>
      </form>
    `;

  root.innerHTML = `
    <div class="auth-screen">
      <div class="auth-shell">
        <div class="auth-brand-panel">
          <img src="/images/logo-light.jpeg" alt="Logo Balanceados DEC" class="auth-logo-card" />
          <div class="auth-brand-top">
            <span class="auth-brand-tag">Sistema de Cartera Local</span>
          </div>
          <h1>${escapeHtml(businessName)}</h1>
          <p class="auth-brand-lead">
            Control de clientes frecuentes, facturas a credito y abonos.
          </p>
          <ul class="auth-highlights">
          <!--
            <li>${icons.shield} <span><strong>Desarrollador:</strong> configuracion, usuarios, auditoria y respaldos</span></li>
            <li>${icons.checkCircle} <span><strong>Local:</strong> interfaz limpia dedicada a ventas, clientes y abonos</span></li>
            <li>${icons.checkCircle} <span>100% local en SQLite, sin internet y con claves cifradas</span></li>
          -->
          </ul>
        </div>
        <div class="auth-form-panel">
          ${rightPanelHtml}
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll("[data-toggle-pass]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = document.getElementById(btn.dataset.togglePass);
      if (!inp) return;
      const showing = inp.type === "password";
      inp.type = showing ? "text" : "password";
      btn.innerHTML = showing ? icons.eyeOff : icons.eye;
      btn.setAttribute("aria-label", showing ? "Ocultar clave" : "Mostrar clave");
      inp.focus();
    });
  });

  if (!initialized) {
    document.getElementById("authRetryStatusBtn")?.addEventListener("click", () => {
      window.location.reload();
    });
    return;
  }

  const userInput = document.getElementById("authLoginUser");
  const passInput = document.getElementById("authLoginPass");
  userInput?.focus();

  document.getElementById("authLoginForm")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const errEl = document.getElementById("authErrorMsg");
    const btn = document.getElementById("authSubmitBtn");
    errEl.textContent = "";
    btn.disabled = true;

    try {
      await authApi.login({
        username: userInput.value.trim(),
        password: passInput.value.trim(),
      });
      hidePinOverlay();
      if (onAuthenticated) onAuthenticated();
    } catch (err) {
      errEl.textContent = err.message;
      passInput.value = "";
      passInput.focus();
      btn.disabled = false;
    }
  });
}

export const showPinOverlay = showAuthScreen;
