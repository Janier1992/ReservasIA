import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createInsforgeMock } from "./helpers/insforgeMock.js";

/**
 * Webhook de Wompi: solo con la firma válida se aplica el pago; la base
 * decide si confirma (una sola vez) y el negocio recibe el correo.
 */
process.env.WOMPI_EVENTS_SECRET = "test_events_secret";
process.env.BILLING_EMAIL = "facturacion@test.local";

const sendEmailMock = vi.fn(async () => ({ ok: true, provider: "brevo" }));
vi.mock("../src/lib/mailer.js", () => ({ sendEmail: (...args: unknown[]) => sendEmailMock(...(args as [])) }));
const alertMock = vi.fn();
vi.mock("../src/lib/alerts.js", () => ({ reportFailure: vi.fn(), reportCriticalFailure: (...args: unknown[]) => alertMock(...args) }));

let insforgeMockInstance = createInsforgeMock({});
vi.mock("../src/lib/insforge.js", () => ({
  get insforgeAdmin() {
    return insforgeMockInstance;
  }
}));

const { createApp } = await import("../src/app.js");
const { verifyWompiEventSignature } = await import("../src/services/payments/wompiService.js");
const { env } = await import("../src/config/env.js");

const ORG = "11111111-aaaa-0000-0000-000000000001";

function signedEvent(transaction: Record<string, unknown>, secret = "test_events_secret", environment = "prod") {
  const timestamp = 1_800_000_000;
  const properties = ["transaction.id", "transaction.status", "transaction.amount_in_cents"];
  const values = properties.map((p) => String(transaction[p.split(".")[1]]));
  const checksum = crypto.createHash("sha256").update(values.join("") + timestamp + secret).digest("hex").toUpperCase();
  return { event: "transaction.updated", data: { transaction }, signature: { properties, checksum }, timestamp, environment };
}

const approved = { id: "tx-1", status: "APPROVED", reference: "RIA-abc", amount_in_cents: 17_850_000, payment_method_type: "NEQUI" };

function mockDb(rpcResult: Record<string, unknown>) {
  insforgeMockInstance = createInsforgeMock(
    {
      business_profiles: { data: { name: "Barbería A", email: "dueno@test.local" }, error: null },
      subscription_payments: { data: { amount: 178_500, note: "Mensualidad (1 mes)", paid_at: "2026-11-29T15:00:00.000Z" }, error: null }
    },
    { apply_online_subscription_payment: { data: rpcResult, error: null } }
  );
}

describe("webhook de Wompi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.WOMPI_ACCEPT_TEST_EVENTS = false;
    mockDb({ result: "confirmed", organization_id: ORG, months: 1, subscription_expires_at: "2026-12-29T15:00:00.000Z", receipt_number: 7 });
  });

  it("valida la firma de Wompi (en mayúsculas o minúsculas) y rechaza otra", () => {
    const event = signedEvent(approved);
    expect(verifyWompiEventSignature(event, "test_events_secret")).toBe(true);
    expect(verifyWompiEventSignature({ ...event, signature: { ...event.signature, checksum: event.signature.checksum.toLowerCase() } }, "test_events_secret")).toBe(true);
    expect(verifyWompiEventSignature(event, "otro_secreto")).toBe(false);
    expect(verifyWompiEventSignature({ ...event, data: { transaction: { ...approved, amount_in_cents: 1 } } }, "test_events_secret")).toBe(false);
  });

  it("un pago aprobado se aplica y el negocio recibe el correo", async () => {
    const res = await request(createApp()).post("/api/webhooks/wompi").send(signedEvent(approved));
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe("confirmed");
    expect(insforgeMockInstance.database.rpc).toHaveBeenCalledWith("apply_online_subscription_payment", {
      p_reference: "RIA-abc",
      p_transaction_id: "tx-1",
      p_status: "APPROVED",
      p_amount_in_cents: 17_850_000
    });
    // Comprobante al negocio (las respuestas van a facturación) y aviso a facturación.
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    const [customer, billing] = sendEmailMock.mock.calls.map((call) => (call as unknown as [{ to: string; subject: string; html: string; replyTo?: string }])[0]);
    expect(customer).toMatchObject({ to: "dueno@test.local", subject: "Comprobante de pago RIA-07 — ReservasIA", replyTo: "facturacion@test.local" });
    expect(customer.html).toContain("$178.500");
    expect(customer.html).toContain("Nequi");
    expect(billing.to).toEqual(["facturacion@test.local"]);
    expect(billing.subject).toContain("Barbería A");
    expect(billing.html).toContain("dueno@test.local");
  });

  it("una firma falsa no toca la base", async () => {
    const res = await request(createApp()).post("/api/webhooks/wompi").send(signedEvent(approved, "secreto_falso"));
    expect(res.status).toBe(401);
    expect(insforgeMockInstance.database.rpc).not.toHaveBeenCalled();
  });

  it("un evento pendiente se ignora: llega otro aviso con el estado final", async () => {
    const res = await request(createApp()).post("/api/webhooks/wompi").send(signedEvent({ ...approved, status: "PENDING" }));
    expect(res.body.outcome).toBe("ignored");
    expect(insforgeMockInstance.database.rpc).not.toHaveBeenCalled();
  });

  it("un reintento de Wompi responde 200 sin volver a avisar", async () => {
    mockDb({ result: "already_processed", status: "confirmed" });
    const res = await request(createApp()).post("/api/webhooks/wompi").send(signedEvent(approved));
    expect(res.status).toBe(200);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("si el monto no coincide con el firmado, alerta a soporte", async () => {
    mockDb({ result: "amount_mismatch", organization_id: ORG });
    const res = await request(createApp()).post("/api/webhooks/wompi").send(signedEvent(approved));
    expect(res.body.outcome).toBe("amount_mismatch");
    expect(alertMock).toHaveBeenCalledWith("wompi_payment", expect.any(Error));
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("un pago de pruebas (Sandbox) no activa la suscripción real", async () => {
    const res = await request(createApp()).post("/api/webhooks/wompi").send(signedEvent(approved, "test_events_secret", "test"));
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe("ignored_test");
    expect(insforgeMockInstance.database.rpc).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("con WOMPI_ACCEPT_TEST_EVENTS el pago de pruebas sí se aplica", async () => {
    env.WOMPI_ACCEPT_TEST_EVENTS = true;
    const res = await request(createApp()).post("/api/webhooks/wompi").send(signedEvent(approved, "test_events_secret", "test"));
    expect(res.body.outcome).toBe("confirmed");
    expect(insforgeMockInstance.database.rpc).toHaveBeenCalledTimes(1);
  });

  it("si la base falla responde 500 para que Wompi reintente", async () => {
    insforgeMockInstance = createInsforgeMock({}, { apply_online_subscription_payment: { data: null, error: { message: "timeout" } } });
    const res = await request(createApp()).post("/api/webhooks/wompi").send(signedEvent(approved));
    expect(res.status).toBe(500);
  });
});

describe("límite de pedidos del webhook de Wompi", () => {
  it("corta a quien manda demasiados avisos por minuto", async () => {
    mockDb({ result: "already_processed", status: "confirmed" });
    const app = createApp();
    const statuses: number[] = [];
    for (let i = 0; i < 125; i++) statuses.push((await request(app).post("/api/webhooks/wompi").send(signedEvent(approved))).status);
    // El contador es del proceso: los tests anteriores ya usaron algunos avisos.
    expect(statuses[0]).toBe(200);
    expect(statuses.filter((s) => s === 200).length).toBeGreaterThanOrEqual(110);
    expect(statuses.at(-1)).toBe(429);
  });
});
