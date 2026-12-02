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
 * El diseño sigue el de una factura de Siigo o Alegra (emisor, número,
 * cliente, ítems, totales, valor en letras), pero el título dice
 * "Comprobante de pago": no tiene CUFE ni validación de la DIAN.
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
  /** Quien emite el comprobante (Synflow). Los vacíos no se muestran. */
  issuer: ReceiptIssuer;
  businessName: string;
  businessEmail: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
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

export interface ReceiptIssuer {
  name: string;
  nit: string;
  address: string;
  phone: string;
  email: string;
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

/** RIA-01, RIA-02… RIA-123; sin consecutivo, la referencia de Wompi. */
export function receiptLabel(data: Pick<ReceiptData, "receiptNumber" | "reference">): string {
  return data.receiptNumber != null ? `RIA-${String(data.receiptNumber).padStart(2, "0")}` : data.reference;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------------------
// Valor en letras (como en las facturas de Siigo o Alegra): "OCHENTA Y DOS
// MIL CIENTO DIEZ PESOS M/CTE". Enteros hasta 999.999.999.
// ---------------------------------------------------------------------------
const UNITS = ["", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"];
const TEENS = ["diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve"];
const TWENTIES = ["veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const HUNDREDS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

/** "uno" se acorta a "un" antes de un sustantivo (un mil, veintiún pesos). */
function below100(n: number, apocope: boolean): string {
  if (n < 10) return n === 1 && apocope ? "un" : UNITS[n];
  if (n < 20) return TEENS[n - 10];
  if (n < 30) return n === 21 && apocope ? "veintiún" : TWENTIES[n - 20];
  const unit = n % 10;
  return unit === 0 ? TENS[Math.floor(n / 10)] : `${TENS[Math.floor(n / 10)]} y ${below100(unit, apocope)}`;
}

function below1000(n: number, apocope: boolean): string {
  if (n === 100) return "cien";
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? HUNDREDS[hundreds] : "", rest ? below100(rest, apocope) : ""].filter(Boolean).join(" ");
}

export function amountInWords(value: number): string {
  const n = Math.round(Math.abs(value));
  if (n === 0) return "CERO PESOS M/CTE";
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  const parts: string[] = [];
  if (millions) parts.push(millions === 1 ? "un millón" : `${below1000(millions, true)} millones`);
  if (thousands) parts.push(thousands === 1 ? "mil" : `${below1000(thousands, true)} mil`);
  if (rest) parts.push(below1000(rest, true));
  const currency = n === 1 ? "peso" : millions && !thousands && !rest ? "de pesos" : "pesos";
  return `${parts.join(" ")} ${currency} M/CTE`.toUpperCase();
}

// ---------------------------------------------------------------------------
// Plantilla tipo factura (Siigo / Alegra): emisor, número y fechas, cliente,
// detalle por ítem, totales con IVA, valor en letras y datos del pago. Todo
// en tablas con estilos en línea: es lo que respetan Gmail y Outlook.
// ---------------------------------------------------------------------------
const BORDER = "#e4dcd3";
const MUTED = "#6b625a";

function cell(content: string, style = ""): string {
  return `<td style="padding:8px 6px;border-bottom:1px solid ${BORDER};font-size:13px;${style}">${content}</td>`;
}

function issuerBlock(data: ReceiptData): string {
  const issuer = data.issuer;
  const lines = [
    issuer.nit ? `NIT ${escapeHtml(issuer.nit)}` : "",
    issuer.address ? escapeHtml(issuer.address) : "",
    issuer.phone ? `Tel. ${escapeHtml(issuer.phone)}` : "",
    issuer.email ? escapeHtml(issuer.email) : ""
  ].filter(Boolean);
  const logo = data.logoUrl
    ? `<img src="${escapeHtml(data.logoUrl)}" width="52" height="52" alt="ReservasIA" style="display:block;border:0;border-radius:10px" />`
    : "";
  return `<table role="presentation" style="border-collapse:collapse"><tr>
      ${logo ? `<td style="padding-right:12px;vertical-align:top">${logo}</td>` : ""}
      <td style="vertical-align:top">
        <div style="font-size:17px;font-weight:bold;color:${BRAND_COLOR}">ReservasIA</div>
        <div style="font-size:13px;font-weight:bold;margin-top:2px">${escapeHtml(issuer.name)}</div>
        <div style="font-size:12px;color:${MUTED};line-height:1.5">${lines.join("<br/>")}</div>
      </td>
    </tr></table>`;
}

function documentBox(data: ReceiptData, title: string): string {
  return `<table role="presentation" style="width:100%;border-collapse:collapse;border:1px solid ${BRAND_COLOR}">
    <tr><td style="background:${BRAND_COLOR};color:#fff;font-size:12px;font-weight:bold;text-align:center;padding:6px 12px;letter-spacing:.5px">${escapeHtml(title.toUpperCase())}</td></tr>
    <tr><td style="text-align:center;padding:8px 12px;font-size:20px;font-weight:bold">N.º ${escapeHtml(receiptLabel(data))}</td></tr>
    <tr><td style="padding:0 12px 8px;font-size:12px;color:${MUTED};line-height:1.6;text-align:center">
      Fecha de emisión: <strong style="color:#222">${formatDate(data.paidAt, data.timezone)}</strong><br/>
      Hora: <strong style="color:#222">${data.paidAt.toLocaleTimeString("es-CO", { timeZone: data.timezone, hour: "2-digit", minute: "2-digit" })}</strong><br/>
      Estado: <strong style="color:#2e7d32">PAGADO</strong>
    </td></tr>
  </table>`;
}

function customerBlock(data: ReceiptData): string {
  const rows = [
    ["Cliente", escapeHtml(data.businessName)],
    ["Correo", data.businessEmail ? escapeHtml(data.businessEmail) : "—"],
    ...(data.customerPhone ? [["Teléfono", escapeHtml(data.customerPhone)]] : []),
    ...(data.customerAddress ? [["Dirección", escapeHtml(data.customerAddress)]] : [])
  ];
  return `<table role="presentation" style="width:100%;border-collapse:collapse;border:1px solid ${BORDER};border-radius:6px">
    <tr><td colspan="2" style="background:#f7f1e5;padding:6px 10px;font-size:12px;font-weight:bold;color:${MUTED}">DATOS DEL CLIENTE</td></tr>
    ${rows.map(([label, value]) => `<tr><td style="padding:5px 10px;font-size:13px;color:${MUTED};width:80px">${label}</td><td style="padding:5px 10px;font-size:13px">${value}</td></tr>`).join("")}
  </table>`;
}

function itemsTable(data: ReceiptData): string {
  const amounts = splitVat(data.totalCop);
  const until = data.expiresAt ? `<br/><span style="font-size:12px;color:${MUTED}">Servicio activo hasta el ${formatDate(data.expiresAt, data.timezone)}</span>` : "";
  const th = (label: string, align = "left") =>
    `<th style="padding:8px 6px;background:${BRAND_COLOR};color:#fff;font-size:12px;text-align:${align};font-weight:bold">${label}</th>`;
  return `<table style="width:100%;border-collapse:collapse;border:1px solid ${BORDER}">
    <tr>${th("#")}${th("Descripción")}${th("Cant.", "center")}${th("V. unitario", "right")}${th("IVA", "center")}${th("Total", "right")}</tr>
    <tr>
      ${cell("1")}
      ${cell(`Suscripción ReservasIA — ${escapeHtml(data.concept)}${until}`)}
      ${cell("1", "text-align:center")}
      ${cell(formatCop(amounts.subtotal), "text-align:right;white-space:nowrap")}
      ${cell("19%", "text-align:center;white-space:nowrap")}
      ${cell(formatCop(amounts.subtotal), "text-align:right;white-space:nowrap")}
    </tr>
  </table>`;
}

function totalsBlock(data: ReceiptData): string {
  const amounts = splitVat(data.totalCop);
  const line = (label: string, value: string) =>
    `<tr><td style="padding:5px 10px;font-size:13px;color:${MUTED}">${label}</td><td style="padding:5px 10px;font-size:13px;text-align:right">${value}</td></tr>`;
  // Dos bloques que se apilan solos en pantallas angostas (inline-block).
  return `<div style="font-size:0">
    <div style="display:inline-block;vertical-align:top;width:100%;max-width:330px;font-size:12px;color:${MUTED};padding:0 0 10px">
      <strong style="color:#222">Valor en letras:</strong><br/>${escapeHtml(amountInWords(amounts.total))}
    </div>
    <div style="display:inline-block;vertical-align:top;width:100%;max-width:260px">
      <table role="presentation" style="width:100%;border-collapse:collapse;border:1px solid ${BORDER}">
        ${line("Subtotal", formatCop(amounts.subtotal))}
        ${line("Descuentos", formatCop(0))}
        ${line("IVA 19 %", formatCop(amounts.vat))}
        <tr><td style="padding:8px 10px;background:${BRAND_COLOR};color:#fff;font-weight:bold;font-size:14px">TOTAL</td><td style="padding:8px 10px;background:${BRAND_COLOR};color:#fff;font-weight:bold;font-size:14px;text-align:right">${formatCop(amounts.total)}</td></tr>
      </table>
    </div>
  </div>`;
}

function paymentBlock(data: ReceiptData): string {
  const rows = [
    ["Forma de pago", "Contado"],
    ["Medio de pago", escapeHtml(paymentMethodLabel(data.paymentMethod))],
    ["Fecha del pago", formatDate(data.paidAt, data.timezone, true)],
    ["Referencia", escapeHtml(data.reference)],
    ...(data.transactionId ? [["Transacción Wompi", escapeHtml(data.transactionId)]] : [])
  ];
  return `<table role="presentation" style="width:100%;border-collapse:collapse;border:1px solid ${BORDER}">
    <tr><td colspan="2" style="background:#f7f1e5;padding:6px 10px;font-size:12px;font-weight:bold;color:${MUTED}">INFORMACIÓN DEL PAGO</td></tr>
    ${rows.map(([label, value]) => `<tr><td style="padding:5px 10px;font-size:12px;color:${MUTED};width:110px">${label}</td><td style="padding:5px 10px;font-size:12px;word-break:break-all">${value}</td></tr>`).join("")}
  </table>`;
}

/** El documento completo; lo usan los dos correos con distinto texto arriba y abajo. */
function invoiceDocument(data: ReceiptData, title: string, intro: string, footer: string): string {
  const spacer = `<tr><td style="height:14px"></td></tr>`;
  return `<div style="background:#f3efe9;padding:16px 0;font-family:Arial,Helvetica,sans-serif;color:#222">
  <table role="presentation" style="width:100%;max-width:640px;margin:0 auto;border-collapse:collapse;background:#fff;border:1px solid ${BORDER};border-top:6px solid ${BRAND_COLOR}">
    <tr><td style="padding:20px 18px 0">
      <div style="font-size:0">
        <div style="display:inline-block;vertical-align:top;width:100%;max-width:340px;padding-bottom:12px">${issuerBlock(data)}</div>
        <div style="display:inline-block;vertical-align:top;width:100%;max-width:254px">${documentBox(data, title)}</div>
      </div>
    </td></tr>
    <tr><td style="padding:16px 18px 0;font-size:14px">${intro}</td></tr>
    <tr><td style="padding:0 18px">
      <table role="presentation" style="width:100%;border-collapse:collapse">
        ${spacer}<tr><td>${customerBlock(data)}</td></tr>
        ${spacer}<tr><td>${itemsTable(data)}</td></tr>
        ${spacer}<tr><td>${totalsBlock(data)}</td></tr>
        ${spacer}<tr><td>${paymentBlock(data)}</td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:16px 18px 20px;font-size:11px;color:${MUTED};line-height:1.5">${footer}</td></tr>
    <tr><td style="background:#f7f1e5;padding:10px 18px;font-size:11px;color:${MUTED};text-align:center">Documento generado por ReservasIA · ${escapeHtml(data.issuer.name)}</td></tr>
  </table>
</div>`;
}

const NOT_AN_E_INVOICE =
  "Este documento es un comprobante de pago y no reemplaza la factura electrónica de venta validada por la DIAN.";

export function customerReceiptEmail(data: ReceiptData): { subject: string; html: string } {
  return {
    subject: `Comprobante de pago ${receiptLabel(data)} — ReservasIA`,
    html: invoiceDocument(
      data,
      "Comprobante de pago",
      `¡Hola! Recibimos el pago de la suscripción de ReservasIA para <strong>${escapeHtml(data.businessName)}</strong>. Gracias por confiar en nosotros.`,
      `${NOT_AN_E_INVOICE} Si necesitás la factura electrónica a nombre de tu empresa, respondé este correo con tu NIT o cédula y razón social.`
    )
  };
}

export function billingNotificationEmail(data: ReceiptData): { subject: string; html: string } {
  const amounts = splitVat(data.totalCop);
  return {
    subject: `Pago recibido ${formatCop(amounts.total)} — ${data.businessName} (${receiptLabel(data)})`,
    html: invoiceDocument(
      data,
      "Pago recibido",
      `Entró un pago en línea de la suscripción. Wompi lo abona a la cuenta bancaria según su ciclo de dispersión. <strong>Pendiente: emitir la factura electrónica de este pago.</strong>`,
      NOT_AN_E_INVOICE
    )
  };
}
