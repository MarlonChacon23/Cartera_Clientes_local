/**
 * Controlador principal de la aplicacion: sesiones por rol (Desarrollador / Local), navegacion y Dashboard.
 */

import { authApi, settingsApi } from "./api/endpoints.js";
import { setAuthRequiredHandler } from "./api/http.js";
import { escapeHtml } from "./utils/dom.js";
import { getAppSettings, setAppSettings, setCurrentUserRole } from "./utils/format.js";
import { icons } from "./utils/icons.js";
import { hidePinOverlay, showAuthScreen } from "./components/pinOverlay.js";
import { showToast } from "./components/toast.js";

import { renderDashboardPage } from "./pages/dashboardPage.js";
import { renderCustomersPage } from "./pages/customersPage.js";
import { renderCustomerDetailPage } from "./pages/customerDetailPage.js";
import { renderNewInvoicePage } from "./pages/newInvoicePage.js";
import { renderInvoicesPage } from "./pages/invoicesPage.js";
import { renderProductsPage } from "./pages/productsPage.js";
import { renderSettingsPage } from "./pages/settingsPage.js";
import { renderUsersPage } from "./pages/usersPage.js";

const NAV_ITEMS = [
  { id: "dashboard", label: "Dashboard", icon: icons.home, roles: ["developer", "local"] },
  { id: "customers", label: "Clientes", icon: icons.users, roles: ["developer", "local"] },
  { id: "new-invoice", label: "Nueva Venta", icon: icons.plusCircle, roles: ["developer", "local"] },
  { id: "invoices", label: "Facturas", icon: icons.receipt, roles: ["developer", "local"] },
  { id: "products", label: "Productos", icon: icons.package, roles: ["developer", "local"] },
  { divider: true, roles: ["developer"] },
  { id: "users", label: "Usuarios", icon: icons.shield, roles: ["developer"] },
  { id: "settings", label: "Configuracion", icon: icons.settings, roles: ["developer"] },
];

const PAGES = {
  dashboard: renderDashboardPage,
  customers: renderCustomersPage,
  "customer-detail": renderCustomerDetailPage,
  "new-invoice": renderNewInvoicePage,
  invoices: renderInvoicesPage,
  products: renderProductsPage,
  users: renderUsersPage,
  settings: renderSettingsPage,
};

let currentRoute = "dashboard";
let currentParams = {};
let currentUser = null;
let authMeta = {
  business_name: "Tienda de Mascotas",
  initialized: true,
};

const appShell = document.getElementById("app");
const sidebar = document.getElementById("sidebar");
const backdrop = document.getElementById("sidebarBackdrop");
const pageContent = document.getElementById("pageContent");

function closeMobileSidebar() {
  sidebar?.classList.remove("open");
  backdrop?.classList.add("hidden");
}

function openMobileSidebar() {
  sidebar?.classList.add("open");
  backdrop?.classList.remove("hidden");
}

function renderSidebar() {
  const nav = document.getElementById("sidebarNav");
  if (!nav) return;

  const role = currentUser?.role || "local";
  const activeNavId = currentRoute === "customer-detail" ? "customers" : currentRoute;

  nav.innerHTML = NAV_ITEMS.filter((item) => !item.roles || item.roles.includes(role))
    .map((item) => {
      if (item.divider) return `<div class="nav-divider"></div>`;
      return `
        <button type="button" class="nav-item ${item.id === activeNavId ? "active" : ""}" data-nav="${item.id}">
          ${item.icon}
          <span>${item.label}</span>
        </button>
      `;
    })
    .join("");

  nav.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      closeMobileSidebar();
      app.navigate(btn.dataset.nav);
    });
  });
}

function openLockScreen(meta = authMeta) {
  currentUser = null;
  setCurrentUserRole("local");
  appShell?.classList.add("hidden");
  showAuthScreen({
    businessName: meta.business_name || getAppSettings().business_name,
    initialized: meta.initialized !== false,
    onAuthenticated: async () => {
      currentRoute = "dashboard";
      currentParams = {};
      await bootstrapAuthenticated();
    },
  });
}

const app = {
  getCurrentUser() {
    return currentUser;
  },

  isDeveloper() {
    return currentUser?.role === "developer";
  },

  setHeader(title, subtitle = "") {
    const titleEl = document.getElementById("pageTitle");
    const subEl = document.getElementById("pageSubtitle");
    if (titleEl) titleEl.textContent = title;
    if (subEl) subEl.textContent = subtitle;
  },

  refreshChrome() {
    const s = getAppSettings();
    const nameEl = document.getElementById("sidebarBusinessName");
    if (nameEl) nameEl.textContent = s.business_name;
    document.title = `${s.business_name} — Cartera de Clientes`;

    const userCard = document.getElementById("sidebarUserCard");
    if (userCard && currentUser) {
      const roleLabel = currentUser.role === "developer" ? "Desarrollador" : "Local";
      const roleClass = currentUser.role === "developer" ? "badge-info" : "badge-paid";
      userCard.innerHTML = `
        <div class="sidebar-user-meta">
          <strong>${escapeHtml(currentUser.full_name)}</strong>
          <span>@${escapeHtml(currentUser.username)}</span>
        </div>
        <span class="badge ${roleClass}">${roleLabel}</span>
      `;
    }

    const lockBtn = document.getElementById("lockAppBtn");
    if (lockBtn) {
      lockBtn.classList.remove("hidden");
      lockBtn.innerHTML = `${icons.logout} Cerrar sesion`;
    }
  },

  async syncSettingsAndAuth() {
    const authRes = await authApi.status();
    authMeta = {
      business_name: authRes.business_name || getAppSettings().business_name,
      initialized: Boolean(authRes.initialized),
    };

    if (!authRes.initialized || !authRes.authenticated || !authRes.user) {
      openLockScreen(authMeta);
      return false;
    }

    currentUser = authRes.user;
    setCurrentUserRole(currentUser.role);
    hidePinOverlay();
    appShell?.classList.remove("hidden");
    const setRes = await settingsApi.get();
    setAppSettings(setRes.settings);
    authMeta.business_name = setRes.settings.business_name;
    app.refreshChrome();
    return true;
  },

  async navigate(route, params = {}) {
    let target = PAGES[route] ? route : "dashboard";
    if ((target === "settings" || target === "users") && !app.isDeveloper()) {
      target = "dashboard";
    }
    currentRoute = target;
    currentParams = params;
    renderSidebar();
    window.scrollTo({ top: 0, behavior: "instant" });
    await PAGES[currentRoute](pageContent, app, currentParams);
  },

  async reloadCurrentPage() {
    await PAGES[currentRoute](pageContent, app, currentParams);
  },
};

async function bootstrapAuthenticated() {
  const ok = await app.syncSettingsAndAuth();
  if (!ok) return;
  renderSidebar();
  await app.navigate(currentRoute, currentParams);
}

function initStaticChrome() {
  appShell?.classList.add("hidden");

  const brandLogo = document.getElementById("brandLogo");
  if (brandLogo) {
    brandLogo.innerHTML = `<img src="/images/favicon.png" alt="Logo" />`;
  }

  const menuBtn = document.getElementById("mobileMenuBtn");
  if (menuBtn) {
    menuBtn.innerHTML = icons.menu;
    menuBtn.addEventListener("click", openMobileSidebar);
  }

  backdrop?.addEventListener("click", closeMobileSidebar);

  document.getElementById("lockAppBtn")?.addEventListener("click", async () => {
    try {
      await authApi.logout();
      openLockScreen({ ...authMeta, initialized: true });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  setAuthRequiredHandler(() => {
    openLockScreen({ ...authMeta, initialized: true });
  });
}

initStaticChrome();
bootstrapAuthenticated().catch((err) => {
  showToast(err.message || "Error al iniciar la aplicacion.", "error");
});
