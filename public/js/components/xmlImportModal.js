/**
 * Modal de importacion de Facturas Electronicas XML (SRI Ecuador):
 * - Arrastrar y soltar o seleccionar archivo .xml
 * - Detecta duplicados por claveAcceso / numero de factura
 * - Empareja o crea automaticamente el cliente (por Cedula/RUC o nombre)
 * - Opcionalmente agrega productos nuevos al catalogo automaticamente
 */

import { customersApi, invoicesApi } from "../api/endpoints.js";
import { escapeHtml } from "../utils/dom.js";
import { formatDate, formatMoney } from "../utils/format.js";
import { icons } from "../utils/icons.js";
import { closeModal, openModal } from "./modal.js";
import { openInvoiceReceiptModal } from "./receiptModal.js";
import { showToast } from "./toast.js";

const METHODS = ["Efectivo", "Transferencia", "Tarjeta", "Otro"];

export async function openXmlImportModal({ onImported } = {}) {
  let existingCustomers = [];
  try {
    const res = await customersApi.list();
    existingCustomers = res.customers || [];
  } catch {
    existingCustomers = [];
  }

  let parsed = null;
  let selectedFileName = "";
  let linkedCustomerId = null;

  function renderDropStep() {
    openModal({
      title: "Importar factura electronica (XML)",
      size: "lg",
      bodyHtml: `
        <p style="margin:0 0 14px; font-size:14px; color:var(--text-secondary);">
          Sube el archivo <strong>.xml</strong> generado por tu sistema de facturacion del SRI. Leeremos automaticamente el cliente, numero de factura, fecha, productos y total exacto.
        </p>

        <div id="xmlDropzone" class="xml-dropzone" tabindex="0" role="button" aria-label="Seleccionar archivo XML">
          <div class="xml-dropzone-icon">${icons.upload}</div>
          <strong>Arrastra aqui tu archivo .xml</strong>
          <span>o haz clic para buscarlo en tu computador</span>
          <input id="xmlFileInput" type="file" accept=".xml,text/xml,application/xml" class="hidden" />
        </div>

        <div id="xmlParseStatus" style="margin-top:12px; font-size:13.5px; color:var(--text-muted); text-align:center;"></div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-secondary" id="xmlCloseBtn">Cancelar</button>
      `,
      onMount: () => {
        document.getElementById("xmlCloseBtn")?.addEventListener("click", closeModal);
        const dropzone = document.getElementById("xmlDropzone");
        const fileInput = document.getElementById("xmlFileInput");
        const statusEl = document.getElementById("xmlParseStatus");

        async function handleFile(file) {
          if (!file) return;
          if (!file.name.toLowerCase().endsWith(".xml")) {
            showToast("Selecciona un archivo con extension .xml", "error");
            return;
          }
          if (file.size > 600 * 1024) {
            showToast("El archivo XML supera el limite de 600 KB.", "error");
            return;
          }

          selectedFileName = file.name;
          if (statusEl) statusEl.textContent = "Leyendo factura XML...";

          try {
            const text = await file.text();
            const res = await invoicesApi.parseXml(text);
            parsed = res.parsed;
            linkedCustomerId = parsed.matched_customer ? parsed.matched_customer.id : null;
            renderPreviewStep();
          } catch (err) {
            if (statusEl) statusEl.textContent = "";
            showToast(err.message, "error", 4500);
          }
        }

        dropzone?.addEventListener("click", () => fileInput?.click());
        dropzone?.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            fileInput?.click();
          }
        });
        fileInput?.addEventListener("change", () => {
          if (fileInput.files?.[0]) handleFile(fileInput.files[0]);
        });
        dropzone?.addEventListener("dragover", (ev) => {
          ev.preventDefault();
          dropzone.classList.add("dragover");
        });
        dropzone?.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
        dropzone?.addEventListener("drop", (ev) => {
          ev.preventDefault();
          dropzone.classList.remove("dragover");
          if (ev.dataTransfer?.files?.[0]) handleFile(ev.dataTransfer.files[0]);
        });
      },
    });
  }

  function renderPreviewStep() {
    const dup = parsed.duplicate_invoice;
    const cust = parsed.customer;
    const isNewCust = !linkedCustomerId;

    const customerOptions = existingCustomers
      .map(
        (c) =>
          `<option value="${c.id}" ${c.id === Number(linkedCustomerId) ? "selected" : ""}>
            ${escapeHtml(c.name)}${c.identification ? ` (${escapeHtml(c.identification)})` : ""}
          </option>`
      )
      .join("");

    const itemsRows = parsed.items
      .map(
        (it) => `
        <tr>
          <td>
            <strong>${escapeHtml(it.description)}</strong>
            ${it.is_new_product ? `<span class="badge badge-info" style="margin-left:6px;">Nuevo</span>` : ""}
            <div style="font-size:11.5px; color:var(--text-muted);">
              ${it.code ? `Cod: ${escapeHtml(it.code)} · ` : ""}${escapeHtml(it.category)} · ${escapeHtml(it.unit)}
            </div>
          </td>
          <td class="text-right tabular">${escapeHtml(it.quantity)}</td>
          <td class="text-right tabular">${escapeHtml(formatMoney(it.unit_price))}</td>
          <td class="text-right tabular"><strong>${escapeHtml(formatMoney(it.subtotal))}</strong></td>
        </tr>
      `
      )
      .join("");

    openModal({
      title: `Vista previa XML — ${parsed.invoice_number || selectedFileName}`,
      size: "lg",
      bodyHtml: `
        ${
          dup
            ? `
            <div class="alert alert-warning" style="margin-bottom:14px; border-color:var(--danger-border); background:var(--danger-bg); color:var(--danger);">
              <div>
                <strong>Esta factura XML ya fue importada anteriormente</strong><br/>
                Ya existe la factura <strong>${escapeHtml(dup.invoice_number)}</strong> del ${escapeHtml(formatDate(dup.date))} para ${escapeHtml(dup.customer_name)} (${escapeHtml(formatMoney(dup.total))}). No se puede importar dos veces para evitar cobrar doble.
              </div>
            </div>
          `
            : ""
        }

        <div class="xml-summary-bar">
          <div>
            <small>Factura oficial SRI</small>
            <strong>${escapeHtml(parsed.invoice_number || "Sin secuencial")}</strong>
          </div>
          <div>
            <small>Fecha emision</small>
            <strong>${escapeHtml(formatDate(parsed.date))}</strong>
          </div>
          <div>
            <small>Estado SRI</small>
            <span class="badge badge-paid">${escapeHtml(parsed.auth_status || "XML Valido")}</span>
          </div>
          <div style="text-align:right;">
            <small>Total factura</small>
            <strong class="tabular" style="font-size:18px; color:var(--primary);">${escapeHtml(formatMoney(parsed.total))}</strong>
          </div>
        </div>

        <!-- Cliente detectado -->
        <div class="xml-customer-box">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
            <strong>Cliente en el XML: ${escapeHtml(cust.name)}</strong>
            ${
              isNewCust
                ? `<span class="badge badge-info">Cliente nuevo — se creara automaticamente</span>`
                : `<span class="badge badge-paid">Cliente encontrado en tu cartera</span>`
            }
          </div>
          <div style="font-size:13px; color:var(--text-secondary); display:flex; gap:14px; flex-wrap:wrap; margin-bottom:10px;">
            ${cust.identification ? `<span><strong>RUC / Cedula:</strong> ${escapeHtml(cust.identification)}</span>` : ""}
            ${cust.address ? `<span><strong>Direccion:</strong> ${escapeHtml(cust.address)}</span>` : ""}
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="xmlCustomerLink">Asignar a cliente</label>
              <select id="xmlCustomerLink" class="select">
                <option value="" ${!linkedCustomerId ? "selected" : ""}>+ Crear cliente nuevo: ${escapeHtml(cust.name)}</option>
                ${customerOptions}
              </select>
            </div>
            <div class="field ${isNewCust ? "" : "hidden"}" id="xmlNewPhoneWrap">
              <label for="xmlNewPhone">Telefono / WhatsApp (opcional)</label>
              <input id="xmlNewPhone" class="input" type="text" maxlength="40"
                value="${escapeHtml(cust.phone || "")}" placeholder="Ej. 099 123 4567" />
            </div>
          </div>
        </div>

        <!-- Productos del XML -->
        <div style="margin:14px 0 8px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <strong style="font-size:14px;">Productos (${parsed.items.length} linea(s))</strong>
          ${
            parsed.new_products_count > 0
              ? `
              <label style="display:inline-flex; align-items:center; gap:7px; font-size:13px; color:var(--text-secondary); cursor:pointer;">
                <input id="xmlAutoSaveProducts" type="checkbox" checked />
                Guardar los ${parsed.new_products_count} producto(s) nuevos en mi catalogo
              </label>
            `
              : `<span style="font-size:12.5px; color:var(--success);">Todos los productos ya existen en tu catalogo</span>`
          }
        </div>

        <div class="table-wrap" style="max-height:220px; overflow-y:auto; border:1px solid var(--border); border-radius:var(--radius-sm);">
          <table class="data-table">
            <thead>
              <tr>
                <th>Producto</th>
                <th class="text-right">Cant.</th>
                <th class="text-right">Precio</th>
                <th class="text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody>${itemsRows}</tbody>
          </table>
        </div>

        ${
          !dup
            ? `
            <div class="invoice-total-box" style="margin-top:14px;">
              <div class="form-grid">
                <div class="field">
                  <label for="xmlInitialPayment">¿Deja algun abono hoy?</label>
                  <input id="xmlInitialPayment" class="input tabular" type="number" min="0" max="${parsed.total}" step="0.01" value="0" />
                  <div style="display:flex; gap:6px; margin-top:4px;">
                    <button type="button" class="pill-btn" style="padding:3px 9px; font-size:12px;" id="xmlAllCreditBtn">Todo fiado</button>
                    <button type="button" class="pill-btn" style="padding:3px 9px; font-size:12px;" id="xmlAllCashBtn">Pagado hoy</button>
                  </div>
                </div>
                <div class="field">
                  <label for="xmlPayMethod">Forma de pago (si abona)</label>
                  <select id="xmlPayMethod" class="select">
                    ${METHODS.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("")}
                  </select>
                </div>
                <div class="field full">
                  <label for="xmlNotes">Nota opcional</label>
                  <input id="xmlNotes" class="input" type="text" maxlength="300" placeholder="Ej. Importada de factura electronica, paga en 15 dias" />
                </div>
              </div>
              <div class="total-row grand" style="margin-top:10px;">
                <span>Queda a la cuenta (fiado)</span>
                <span id="xmlRemainingDisplay" class="tabular amount-debt">${escapeHtml(formatMoney(parsed.total))}</span>
              </div>
            </div>
          `
            : ""
        }
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="xmlPickAnotherBtn">Elegir otro XML</button>
        <button type="button" class="btn btn-secondary" id="xmlCancelPreviewBtn">Cancelar</button>
        ${
          dup
            ? `<button type="button" class="btn btn-primary" id="xmlViewDupBtn">Ver factura existente</button>`
            : `<button type="button" class="btn btn-primary" id="xmlConfirmImportBtn">Importar factura y sumar a cuenta</button>`
        }
      `,
      onMount: () => {
        document.getElementById("xmlCancelPreviewBtn")?.addEventListener("click", closeModal);
        document.getElementById("xmlPickAnotherBtn")?.addEventListener("click", () => {
          parsed = null;
          renderDropStep();
        });

        if (dup) {
          document.getElementById("xmlViewDupBtn")?.addEventListener("click", () => {
            closeModal();
            openInvoiceReceiptModal(dup.id);
          });
          return;
        }

        const linkSel = document.getElementById("xmlCustomerLink");
        const phoneWrap = document.getElementById("xmlNewPhoneWrap");
        linkSel?.addEventListener("change", () => {
          linkedCustomerId = linkSel.value ? Number(linkSel.value) : null;
          phoneWrap?.classList.toggle("hidden", Boolean(linkedCustomerId));
        });

        const initPayEl = document.getElementById("xmlInitialPayment");
        const remEl = document.getElementById("xmlRemainingDisplay");

        function updateRemaining() {
          const paid = Math.max(0, Number(initPayEl?.value || 0));
          const rem = Math.max(0, Math.round((parsed.total - paid) * 100) / 100);
          if (remEl) remEl.textContent = formatMoney(rem);
        }

        initPayEl?.addEventListener("input", updateRemaining);
        document.getElementById("xmlAllCreditBtn")?.addEventListener("click", () => {
          if (initPayEl) initPayEl.value = "0";
          updateRemaining();
        });
        document.getElementById("xmlAllCashBtn")?.addEventListener("click", () => {
          if (initPayEl) initPayEl.value = Number(parsed.total).toFixed(2);
          updateRemaining();
        });

        document.getElementById("xmlConfirmImportBtn")?.addEventListener("click", async () => {
          const btn = document.getElementById("xmlConfirmImportBtn");
          btn.disabled = true;

          const autoSave = document.getElementById("xmlAutoSaveProducts")?.checked ?? false;
          const payload = {
            invoice_number: parsed.invoice_number,
            access_key: parsed.access_key,
            date: parsed.date,
            notes: document.getElementById("xmlNotes")?.value.trim() || "",
            initial_payment: Number(initPayEl?.value || 0),
            payment_method: document.getElementById("xmlPayMethod")?.value || "Efectivo",
            auto_save_products: autoSave,
            items: parsed.items,
          };

          if (linkedCustomerId) {
            payload.customer_id = linkedCustomerId;
            if (cust.identification) {
              payload.link_identification = cust.identification;
            }
          } else {
            payload.new_customer = {
              name: cust.name,
              identification: cust.identification,
              address: cust.address,
              phone: document.getElementById("xmlNewPhone")?.value.trim() || cust.phone || "",
              notes: cust.notes || "",
            };
          }

          try {
            const res = await invoicesApi.create(payload);
            showToast(
              `Factura ${res.invoice.invoice_number} importada y sumada a ${res.invoice.customer_name}.`,
              "success",
              4200
            );
            closeModal();
            if (onImported) onImported(res.invoice);
          } catch (err) {
            showToast(err.message, "error", 4500);
            btn.disabled = false;
          }
        });
      },
    });
  }

  renderDropStep();
}
