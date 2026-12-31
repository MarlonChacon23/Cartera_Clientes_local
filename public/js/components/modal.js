/**
 * Gestor de ventanas modales y dialogos de confirmacion.
 */

import { escapeHtml } from "../utils/dom.js";
import { icons } from "../utils/icons.js";

export function closeModal() {
  const root = document.getElementById("modalRoot");
  if (root) root.innerHTML = "";
}

export function openModal({ title, bodyHtml, footerHtml = "", size = "md", onMount = null }) {
  const root = document.getElementById("modalRoot");
  if (!root) return;

  const sizeClass = size === "lg" ? "modal-lg" : "";
  root.innerHTML = `
    <div class="modal-backdrop" id="activeModalBackdrop">
      <div class="modal-box ${sizeClass}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-header no-print">
          <h2>${escapeHtml(title)}</h2>
          <button type="button" class="icon-btn" id="modalCloseBtn" aria-label="Cerrar">${icons.close}</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer no-print">${footerHtml}</div>` : ""}
      </div>
    </div>
  `;

  const backdrop = document.getElementById("activeModalBackdrop");
  const closeBtn = document.getElementById("modalCloseBtn");

  closeBtn?.addEventListener("click", closeModal);
  backdrop?.addEventListener("click", (ev) => {
    if (ev.target === backdrop) closeModal();
  });

  const onEsc = (ev) => {
    if (ev.key === "Escape") {
      closeModal();
      document.removeEventListener("keydown", onEsc);
    }
  };
  document.addEventListener("keydown", onEsc);

  if (onMount) onMount(backdrop);
}

export function openConfirmModal({
  title,
  message,
  confirmLabel = "Confirmar",
  danger = false,
  askReason = false,
  reasonPlaceholder = "Ej. Error de digitacion",
  onConfirm,
}) {
  const reasonHtml = askReason
    ? `
      <div class="field" style="margin-top: 14px;">
        <label for="confirmReasonInput">Motivo (opcional)</label>
        <input id="confirmReasonInput" class="input" type="text" maxlength="200" placeholder="${escapeHtml(reasonPlaceholder)}" />
      </div>
    `
    : "";

  openModal({
    title,
    bodyHtml: `<p style="margin:0; color: var(--text-secondary);">${escapeHtml(message)}</p>${reasonHtml}`,
    footerHtml: `
      <button type="button" class="btn btn-secondary" id="confirmCancelBtn">Cancelar</button>
      <button type="button" class="btn ${danger ? "btn-danger-soft" : "btn-primary"}" id="confirmOkBtn">${escapeHtml(confirmLabel)}</button>
    `,
    onMount: () => {
      document.getElementById("confirmCancelBtn")?.addEventListener("click", closeModal);
      document.getElementById("confirmOkBtn")?.addEventListener("click", async () => {
        const btn = document.getElementById("confirmOkBtn");
        const reason = document.getElementById("confirmReasonInput")?.value || "";
        btn.disabled = true;
        try {
          await onConfirm(reason);
          closeModal();
        } catch (err) {
          btn.disabled = false;
          throw err;
        }
      });
    },
  });
}
