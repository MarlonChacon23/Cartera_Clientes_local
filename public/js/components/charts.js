/**
 * Graficas SVG ligeras y 100% offline para el Dashboard:
 * - Barras agrupadas de los ultimos 7 dias (Facturado vs. Cobrado)
 * - Dona de estado de facturas (Pagadas, Parciales, Pendientes)
 */

import { escapeHtml } from "../utils/dom.js";
import { formatMoney } from "../utils/format.js";

export function renderWeeklyBarChart(dailySeries = []) {
  if (!dailySeries.length) {
    return `<div class="chart-empty">Sin datos de los ultimos 7 dias.</div>`;
  }

  const maxVal = Math.max(
    10,
    ...dailySeries.map((d) => Math.max(Number(d.billed || 0), Number(d.paid || 0)))
  );
  // Redondeo limpio hacia arriba para la escala visual
  const scaleMax = Math.ceil(maxVal / 10) * 10 || 10;

  const width = 560;
  const height = 220;
  const padLeft = 12;
  const padRight = 12;
  const padTop = 18;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / dailySeries.length;
  const barW = Math.min(20, Math.floor(slotW * 0.28));
  const gap = 5;

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((ratio) => {
      const y = padTop + plotH - ratio * plotH;
      return `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" stroke="#ece7de" stroke-dasharray="${ratio === 0 ? "0" : "4 4"}" />`;
    })
    .join("");

  const bars = dailySeries
    .map((d, i) => {
      const centerX = padLeft + slotW * i + slotW / 2;
      const billedVal = Number(d.billed || 0);
      const paidVal = Number(d.paid || 0);

      const billedH = billedVal > 0 ? Math.max(4, (billedVal / scaleMax) * plotH) : 2;
      const paidH = paidVal > 0 ? Math.max(4, (paidVal / scaleMax) * plotH) : 2;

      const xBilled = centerX - barW - gap / 2;
      const yBilled = padTop + plotH - billedH;

      const xPaid = centerX + gap / 2;
      const yPaid = padTop + plotH - paidH;

      const isToday = i === dailySeries.length - 1;
      const tooltipText = `${d.label} ${d.day_num} · Facturado: ${formatMoney(billedVal)} | Cobrado: ${formatMoney(paidVal)}`;

      return `
        <g class="chart-bar-group">
          <title>${escapeHtml(tooltipText)}</title>
          <rect x="${xBilled.toFixed(1)}" y="${yBilled.toFixed(1)}" width="${barW}" height="${billedH.toFixed(1)}"
            rx="5" fill="${billedVal > 0 ? "#3b73c4" : "#e2e8f0"}" />
          <rect x="${xPaid.toFixed(1)}" y="${yPaid.toFixed(1)}" width="${barW}" height="${paidH.toFixed(1)}"
            rx="5" fill="${paidVal > 0 ? "#15803d" : "#e2e8f0"}" />
          <text x="${centerX.toFixed(1)}" y="${height - 18}" text-anchor="middle"
            font-size="11.5" font-weight="${isToday ? "700" : "600"}"
            fill="${isToday ? "#2b599e" : "#475569"}">${escapeHtml(isToday ? "Hoy" : d.label)}</text>
          <text x="${centerX.toFixed(1)}" y="${height - 4}" text-anchor="middle"
            font-size="10.5" fill="#8a8176">${escapeHtml(d.day_num)}</text>
        </g>
      `;
    })
    .join("");

  const weekBilled = dailySeries.reduce((s, d) => s + Number(d.billed || 0), 0);
  const weekPaid = dailySeries.reduce((s, d) => s + Number(d.paid || 0), 0);

  return `
    <div class="chart-summary-row">
      <div class="chart-legend">
        <span class="legend-item"><i class="dot dot-orange"></i>Facturado 7 dias: <strong class="tabular">${escapeHtml(formatMoney(weekBilled))}</strong></span>
        <span class="legend-item"><i class="dot dot-green"></i>Cobrado 7 dias: <strong class="tabular">${escapeHtml(formatMoney(weekPaid))}</strong></span>
      </div>
    </div>
    <div class="svg-chart-wrap">
      <svg viewBox="0 0 ${width} ${height}" class="bar-chart-svg" role="img" aria-label="Grafica de facturado y cobrado de los ultimos 7 dias">
        ${gridLines}
        ${bars}
      </svg>
    </div>
  `;
}

export function renderInvoiceStatusDonut(breakdown) {
  const total = Number(breakdown?.total_invoices || 0);
  const paid = breakdown?.paid || { count: 0, amount: 0 };
  const partial = breakdown?.partial || { count: 0, amount: 0, balance: 0 };
  const pending = breakdown?.pending || { count: 0, amount: 0 };

  const radius = 58;
  const strokeWidth = 18;
  const cx = 76;
  const cy = 76;
  const circumference = 2 * Math.PI * radius;

  const segments = [
    { label: "Pagadas", count: paid.count, sub: formatMoney(paid.amount), color: "#15803d" },
    { label: "Parciales", count: partial.count, sub: `Debe ${formatMoney(partial.balance || 0)}`, color: "#e5a000" },
    { label: "Pendientes", count: pending.count, sub: formatMoney(pending.amount), color: "#be123c" },
  ];

  let offset = 0;
  const arcs =
    total === 0
      ? `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="#ece7de" stroke-width="${strokeWidth}" />`
      : segments
          .filter((s) => s.count > 0)
          .map((s) => {
            const frac = s.count / total;
            const dash = frac * circumference;
            const dashArray = `${dash.toFixed(2)} ${(circumference - dash).toFixed(2)}`;
            const dashOffset = (-offset).toFixed(2);
            offset += dash;
            return `
              <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none"
                stroke="${s.color}" stroke-width="${strokeWidth}"
                stroke-dasharray="${dashArray}" stroke-dashoffset="${dashOffset}"
                transform="rotate(-90 ${cx} ${cy})" />
            `;
          })
          .join("");

  const legendRows = segments
    .map(
      (s) => `
      <div class="donut-legend-row">
        <div class="donut-legend-left">
          <span class="dot" style="background:${s.color};"></span>
          <div>
            <strong>${escapeHtml(s.label)}</strong>
            <span>${escapeHtml(s.sub)}</span>
          </div>
        </div>
        <strong class="tabular donut-count">${s.count}</strong>
      </div>
    `
    )
    .join("");

  return `
    <div class="donut-layout">
      <div class="donut-svg-box">
        <svg viewBox="0 0 152 152" class="donut-svg" role="img" aria-label="Estado de facturas">
          ${arcs}
          <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="24" font-weight="800" fill="#1d1a16">${total}</text>
          <text x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#8a8176">
            ${total === 1 ? "Factura" : "Facturas"}
          </text>
        </svg>
      </div>
      <div class="donut-legend">${legendRows}</div>
    </div>
  `;
}
