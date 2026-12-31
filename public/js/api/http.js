/**
 * Cliente HTTP centralizado para comunicarse con la API local.
 */

let onAuthRequired = null;

export function setAuthRequiredHandler(fn) {
  onAuthRequired = fn;
}

export async function apiRequest(path, options = {}) {
  const { method = "GET", body = null } = options;
  const headers = {};
  if (body !== null) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = {};
  }

  if (res.status === 401 && data?.code === "AUTH_REQUIRED") {
    if (onAuthRequired) onAuthRequired();
    throw new Error(data.error || "Sesion bloqueada.");
  }

  if (!res.ok) {
    throw new Error(data?.error || "Ocurrio un error al procesar la solicitud.");
  }

  return data;
}
