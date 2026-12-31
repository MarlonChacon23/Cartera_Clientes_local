/**
 * Endpoints de la API separados por dominio de negocio.
 */

import { apiRequest } from "./http.js";

function toQuery(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : "";
}

export const authApi = {
  status: () => apiRequest("/api/auth/status"),
  login: (payload) => apiRequest("/api/auth/login", { method: "POST", body: payload }),
  logout: () => apiRequest("/api/auth/logout", { method: "POST" }),
};

export const usersApi = {
  list: () => apiRequest("/api/users"),
  create: (payload) => apiRequest("/api/users", { method: "POST", body: payload }),
  update: (id, payload) => apiRequest(`/api/users/${id}`, { method: "PUT", body: payload }),
  remove: (id) => apiRequest(`/api/users/${id}`, { method: "DELETE" }),
};

export const dashboardApi = {
  getSummary: () => apiRequest("/api/dashboard"),
};

export const customersApi = {
  list: (params) => apiRequest(`/api/customers${toQuery(params)}`),
  getDetail: (id) => apiRequest(`/api/customers/${id}`),
  create: (payload) => apiRequest("/api/customers", { method: "POST", body: payload }),
  update: (id, payload) => apiRequest(`/api/customers/${id}`, { method: "PUT", body: payload }),
  remove: (id) => apiRequest(`/api/customers/${id}`, { method: "DELETE" }),
};

export const productsApi = {
  list: (params) => apiRequest(`/api/products${toQuery(params)}`),
  create: (payload) => apiRequest("/api/products", { method: "POST", body: payload }),
  update: (id, payload) => apiRequest(`/api/products/${id}`, { method: "PUT", body: payload }),
  remove: (id) => apiRequest(`/api/products/${id}`, { method: "DELETE" }),
};

export const invoicesApi = {
  list: (params) => apiRequest(`/api/invoices${toQuery(params)}`),
  getDetail: (id) => apiRequest(`/api/invoices/${id}`),
  parseXml: (xmlContent) => apiRequest("/api/invoices/parse-xml", { method: "POST", body: { xml_content: xmlContent } }),
  create: (payload) => apiRequest("/api/invoices", { method: "POST", body: payload }),
  void: (id, reason) => apiRequest(`/api/invoices/${id}/void`, { method: "POST", body: { reason } }),
  remove: (id) => apiRequest(`/api/invoices/${id}`, { method: "DELETE" }),
};

export const paymentsApi = {
  list: (params) => apiRequest(`/api/payments${toQuery(params)}`),
  create: (payload) => apiRequest("/api/payments", { method: "POST", body: payload }),
  void: (id, reason) => apiRequest(`/api/payments/${id}/void`, { method: "POST", body: { reason } }),
};

export const settingsApi = {
  get: () => apiRequest("/api/settings"),
  update: (payload) => apiRequest("/api/settings", { method: "PUT", body: payload }),
  backupUrl: "/api/backup",
};
