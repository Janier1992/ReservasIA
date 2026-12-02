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

/** IVA incluido en los precios de la suscripción (app/src/lib/pricing.ts: VAT_RATE). */
const VAT_RATE = 0.19;

export interface ReceiptData {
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

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function row(label: string, value: string, strong = false): string {
  const cell = strong ? `<strong>${value}</strong>` : value;
  return `<tr><td style="padding:6px 0;color:#555">${label}</td><td style="padding:6px 0;text-align:right">${cell}</td></tr>`;
}

/** Tabla con el detalle del pago; la usan los dos correos. */
function receiptTable(data: ReceiptData): string {
  const amounts = splitVat(data.totalCop);
  return `<table style="width:100%;max-width:480px;border-collapse:collapse;font-size:14px">
    ${row("Negocio", escapeHtml(data.businessName))}
    ${row("Concepto", escapeHtml(data.concept))}
    ${row("Fecha del pago", formatDate(data.paidAt, data.timezone, true))}
    ${row("Medio de pago", escapeHtml(paymentMethodLabel(data.paymentMethod)))}
    ${row("Referencia", escapeHtml(data.reference))}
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
    subject: `Comprobante de pago ${data.reference} — ReservasIA`,
    html: `<div style="font-family:Arial,sans-serif;color:#222">
      <p>¡Hola! Recibimos el pago de la suscripción de ReservasIA para <strong>${escapeHtml(data.businessName)}</strong>. Este es tu comprobante:</p>
      ${receiptTable(data)}
      ${until ? `<p>Tu servicio queda activo hasta el <strong>${until}</strong>.</p>` : ""}
      <p style="font-size:12px;color:#666">Este correo es el comprobante de tu pago. Si necesitás la factura electrónica a nombre de tu empresa, respondé este correo con tu NIT o cédula y razón social.</p>
      <p>Gracias por confiar en nosotros.<br/>Equipo ReservasIA · Synflow IA</p>
    </div>`
  };
}

export function billingNotificationEmail(data: ReceiptData): { subject: string; html: string } {
  const amounts = splitVat(data.totalCop);
  return {
    subject: `Pago recibido ${formatCop(amounts.total)} — ${data.businessName} (${data.reference})`,
    html: `<div style="font-family:Arial,sans-serif;color:#222">
      <p>Entró un pago en línea de la suscripción. Wompi lo abona a la cuenta bancaria según su ciclo de dispersión.</p>
      ${receiptTable(data)}
      <p style="font-size:14px">Correo del negocio: ${data.businessEmail ? escapeHtml(data.businessEmail) : "sin correo registrado"}</p>
      <p style="font-size:12px;color:#666">Pendiente: emitir la factura electrónica de este pago.</p>
    </div>`
  };
}
