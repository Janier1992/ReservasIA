/**
 * Comprobantes de pago de la suscripción (pagos en línea con Wompi).
 *
 * Cuando un pago queda confirmado se mandan dos correos con los mismos datos:
 * - al negocio: su comprobante de pago, con el nuevo vencimiento;
 * - a facturación de Synflow (BILLING_EMAIL): el aviso para registrar el
 *   ingreso y emitir la factura electrónica.
 *
 * No es una factura electrónica de la DIAN: esa la emite el software de
 * facturación de Synflow. Este correo es el soporte del pago.
 *
 * Funciones puras (sin red ni base) para poder probarlas.
 */

/** Color de marca de ReservasIA (theme_color del panel). */
const BRAND_COLOR = "#B4513A";

/** IVA incluido en los precios de la suscripción (app/src/lib/pricing.ts: VAT_RATE). */
const VAT_RATE = 0.19;

export interface ReceiptData {
  /** Consecutivo asignado al confirmar el pago (null si la base todavía no lo tiene). */
  receiptNumber: number | null;
  /** URL pública del logo (PNG: los clientes de correo no muestran SVG). */
  logoUrl: string | null;
  businessName: string;
  businessEmail: string | null;
  /** Lo que se pagó, tal como quedó en la nota del pago (plan y meses). */
  concept: string;
  /** Total cobrado en pesos, IVA incluido. */
  totalCop: number;
  reference: string;
  transactionId: string | null;
  paymentMethod: string | null;
  paidAt: Date;
  expiresAt: Date | null;
  timezone: string;
}

export interface ReceiptAmounts {
  subtotal: number;
  vat: number;
  total: number;
}

/** Separa el IVA de un total que ya lo incluye (redondeado a pesos). */
export function splitVat(totalCop: number): ReceiptAmounts {
  const subtotal = Math.round(totalCop / (1 + VAT_RATE));
  return { subtotal, vat: totalCop - subtotal, total: totalCop };
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CARD: "Tarjeta",
  NEQUI: "Nequi",
  PSE: "PSE",
  BANCOLOMBIA_TRANSFER: "Botón Bancolombia",
  BANCOLOMBIA_QR: "QR Bancolombia",
  DAVIPLATA: "Daviplata"
};

export function paymentMethodLabel(type: string | null): string {
  if (!type) return "Pago en línea (Wompi)";
  return PAYMENT_METHOD_LABELS[type] ?? type;
}

function formatCop(value: number): string {
  return `$${Math.round(value).toLocaleString("es-CO")}`;
}

function formatDate(date: Date, timezone: string, withTime = false): string {
  return date.toLocaleString("es-CO", {
    timeZone: timezone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {})
  });
}

/** RIA-000123; sin consecutivo, la referencia de Wompi. */
export function receiptLabel(data: Pick<ReceiptData, "receiptNumber" | "reference">): string {
  return data.receiptNumber != null ? `RIA-${String(data.receiptNumber).padStart(6, "0")}` : data.reference;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function row(label: string, value: string, strong = false): string {
  const cell = strong ? `<strong>${value}</strong>` : value;
  return `<tr><td style="padding:6px 0;color:#555">${label}</td><td style="padding:6px 0;text-align:right">${cell}</td></tr>`;
}

/** Encabezado con el logo y el número de comprobante; lo usan los dos correos. */
function header(data: ReceiptData, title: string): string {
  const logo = data.logoUrl
    ? `<img src="${escapeHtml(data.logoUrl)}" width="40" height="40" alt="ReservasIA" style="display:block;border:0;border-radius:8px" />`
    : "";
  return `<table role="presentation" style="width:100%;border-collapse:collapse;background:${BRAND_COLOR};border-radius:8px 8px 0 0">
    <tr>
      <td style="padding:16px 20px;width:48px">${logo}</td>
      <td style="padding:16px 0;color:#fff;font-size:20px;font-weight:bold">ReservasIA</td>
      <td style="padding:16px 20px;text-align:right;color:#fff;font-size:12px;line-height:1.4">${escapeHtml(title)}<br/><strong style="font-size:16px">N.º ${escapeHtml(receiptLabel(data))}</strong></td>
    </tr>
  </table>`;
}

function layout(data: ReceiptData, title: string, body: string): string {
  return `<div style="font-family:Arial,sans-serif;color:#222;max-width:560px;margin:0 auto;border:1px solid #eee;border-radius:8px">
    ${header(data, title)}
    <div style="padding:20px">${body}</div>
  </div>`;
}

/** Tabla con el detalle del pago; la usan los dos correos. */
function receiptTable(data: ReceiptData): string {
  const amounts = splitVat(data.totalCop);
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">
    ${row("Negocio", escapeHtml(data.businessName))}
    ${row("Concepto", escapeHtml(data.concept))}
    ${row("Fecha del pago", formatDate(data.paidAt, data.timezone, true))}
    ${row("Medio de pago", escapeHtml(paymentMethodLabel(data.paymentMethod)))}
    ${row("Referencia de pago", escapeHtml(data.reference))}
    ${data.transactionId ? row("Transacción Wompi", escapeHtml(data.transactionId)) : ""}
    <tr><td colspan="2" style="border-top:1px solid #ddd;padding-top:6px"></td></tr>
    ${row("Subtotal", formatCop(amounts.subtotal))}
    ${row("IVA (19 %)", formatCop(amounts.vat))}
    ${row("Total pagado", formatCop(amounts.total), true)}
  </table>`;
}

export function customerReceiptEmail(data: ReceiptData): { subject: string; html: string } {
  const until = data.expiresAt ? formatDate(data.expiresAt, data.timezone) : null;
  return {
    subject: `Comprobante de pago ${receiptLabel(data)} — ReservasIA`,
    html: layout(
      data,
      "Comprobante de pago",
      `<p>¡Hola! Recibimos el pago de la suscripción de ReservasIA para <strong>${escapeHtml(data.businessName)}</strong>. Este es tu comprobante:</p>
      ${receiptTable(data)}
      ${until ? `<p>Tu servicio queda activo hasta el <strong>${until}</strong>.</p>` : ""}
      <p style="font-size:12px;color:#666">Este correo es el comprobante de tu pago. Si necesitás la factura electrónica a nombre de tu empresa, respondé este correo con tu NIT o cédula y razón social.</p>
      <p>Gracias por confiar en nosotros.<br/>Equipo ReservasIA · Synflow IA</p>`
    )
  };
}

export function billingNotificationEmail(data: ReceiptData): { subject: string; html: string } {
  const amounts = splitVat(data.totalCop);
  return {
    subject: `Pago recibido ${formatCop(amounts.total)} — ${data.businessName} (${receiptLabel(data)})`,
    html: layout(
      data,
      "Pago recibido",
      `<p>Entró un pago en línea de la suscripción. Wompi lo abona a la cuenta bancaria según su ciclo de dispersión.</p>
      ${receiptTable(data)}
      <p style="font-size:14px">Correo del negocio: ${data.businessEmail ? escapeHtml(data.businessEmail) : "sin correo registrado"}</p>
      <p style="font-size:12px;color:#666">Pendiente: emitir la factura electrónica de este pago.</p>`
    )
  };
}
