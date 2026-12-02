import { describe, expect, it } from "vitest";
import { amountInWords, billingNotificationEmail, customerReceiptEmail, paymentMethodLabel, receiptLabel, splitVat, type ReceiptData } from "../src/services/payments/paymentReceipt.js";

const receipt: ReceiptData = {
  receiptNumber: 123,
  logoUrl: "https://reservas.test/icons/icon-192.png",
  issuer: { name: "SYNFLOW.IA S.A.S", nit: "900.000.000-1", address: "", phone: "", email: "facturacion@test.local" },
  customerPhone: "3001234567",
  customerAddress: null,
  businessName: "Barbería <El Corte>",
  businessEmail: "dueno@test.local",
  concept: "Plan Gestión · Mensualidad (1 mes)",
  totalCop: 82_110,
  reference: "RIA-123-ref",
  transactionId: "tx-9",
  paymentMethod: "CARD",
  paidAt: new Date("2026-12-01T20:00:00.000Z"),
  expiresAt: new Date("2026-12-31T20:00:00.000Z"),
  timezone: "America/Bogota"
};

describe("comprobante de pago", () => {
  it("separa el IVA del total cobrado", () => {
    expect(splitVat(82_110)).toEqual({ subtotal: 69_000, vat: 13_110, total: 82_110 });
    expect(splitVat(5_000)).toEqual({ subtotal: 4_202, vat: 798, total: 5_000 });
  });

  it("el correo al negocio trae el detalle, el IVA y el nuevo vencimiento", () => {
    const { subject, html } = customerReceiptEmail(receipt);
    expect(subject).toBe("Comprobante de pago RIA-123 — ReservasIA");
    expect(html).toContain('src="https://reservas.test/icons/icon-192.png"');
    expect(html).toContain("N.º RIA-123");
    expect(html).toContain("RIA-123-ref"); // la referencia de Wompi sigue en el detalle
    expect(html).toContain("NIT 900.000.000-1");
    expect(html).toContain("OCHENTA Y DOS MIL CIENTO DIEZ PESOS M/CTE");
    expect(html).toContain("3001234567");
    expect(html).toContain("no reemplaza la factura electrónica");
    expect(html).toContain("$69.000");
    expect(html).toContain("$13.110");
    expect(html).toContain("$82.110");
    expect(html).toContain("Tarjeta");
    expect(html).toContain("31/12/2026");
    expect(html).toContain("Barbería &lt;El Corte&gt;"); // el nombre del negocio va escapado
    expect(html).not.toContain("<El Corte>");
  });

  it("el aviso a facturación dice quién pagó y cuánto", () => {
    const { subject, html } = billingNotificationEmail(receipt);
    expect(subject).toContain("$82.110");
    expect(subject).toContain("RIA-123");
    expect(html).toContain("dueno@test.local");
    expect(html).toContain("factura electrónica");
  });

  it("sin consecutivo usa la referencia de Wompi y sin logo no pone imagen", () => {
    const { subject, html } = customerReceiptEmail({ ...receipt, receiptNumber: null, logoUrl: null });
    expect(subject).toBe("Comprobante de pago RIA-123-ref — ReservasIA");
    expect(html).not.toContain("<img");
  });

  it("numera desde RIA-01", () => {
    expect(receiptLabel({ receiptNumber: 1, reference: "x" })).toBe("RIA-01");
    expect(receiptLabel({ receiptNumber: 12, reference: "x" })).toBe("RIA-12");
    expect(receiptLabel({ receiptNumber: 340, reference: "x" })).toBe("RIA-340");
  });

  it("escribe el valor en letras", () => {
    expect(amountInWords(5_000)).toBe("CINCO MIL PESOS M/CTE");
    expect(amountInWords(82_110)).toBe("OCHENTA Y DOS MIL CIENTO DIEZ PESOS M/CTE");
    expect(amountInWords(178_500)).toBe("CIENTO SETENTA Y OCHO MIL QUINIENTOS PESOS M/CTE");
    expect(amountInWords(224_910)).toBe("DOSCIENTOS VEINTICUATRO MIL NOVECIENTOS DIEZ PESOS M/CTE");
    expect(amountInWords(821_100)).toBe("OCHOCIENTOS VEINTIÚN MIL CIEN PESOS M/CTE");
    expect(amountInWords(1_785_000)).toBe("UN MILLÓN SETECIENTOS OCHENTA Y CINCO MIL PESOS M/CTE");
    expect(amountInWords(2_000_000)).toBe("DOS MILLONES DE PESOS M/CTE");
    expect(amountInWords(101_001)).toBe("CIENTO UN MIL UN PESOS M/CTE");
  });

  it("nombra los medios de pago de Wompi", () => {
    expect(paymentMethodLabel("NEQUI")).toBe("Nequi");
    expect(paymentMethodLabel("BANCOLOMBIA_TRANSFER")).toBe("Botón Bancolombia");
    expect(paymentMethodLabel(null)).toBe("Pago en línea (Wompi)");
  });
});
