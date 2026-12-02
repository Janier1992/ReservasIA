import { beforeEach, describe, expect, it, vi } from "vitest";
import { createInsforgeMock } from "./helpers/insforgeMock.js";

process.env.APP_URL = "https://reservas.test";
process.env.BILLING_EMAIL = "facturacion@test.local";

const sendEmailMock = vi.fn(async () => ({ ok: true, provider: "brevo" }));
vi.mock("../src/lib/mailer.js", () => ({ sendEmail: (...args: unknown[]) => sendEmailMock(...(args as [])) }));

let insforgeMockInstance = createInsforgeMock({});
vi.mock("../src/lib/insforge.js", () => ({
  get insforgeAdmin() {
    return insforgeMockInstance;
  }
}));

const { reminderKindFor, reminderEmail, sendSubscriptionReminders } = await import("../src/services/subscription/subscriptionReminders.js");

const NOW = new Date("2026-12-05T15:00:00.000Z");
const inHours = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();
const org = (over: Record<string, unknown>) => ({
  id: "org-1",
  name: "Barbería A",
  status: "active",
  subscription_expires_at: inHours(72),
  trial_ends_at: null,
  ...over
});

describe("qué recordatorio le toca a cada negocio", () => {
  it("5 días antes, 1 día antes y al quedar suspendido", () => {
    expect(reminderKindFor(org({ subscription_expires_at: inHours(6 * 24) }), NOW)).toBeNull();
    expect(reminderKindFor(org({ subscription_expires_at: inHours(5 * 24) }), NOW)).toBe("expiring_5d");
    expect(reminderKindFor(org({ subscription_expires_at: inHours(30) }), NOW)).toBe("expiring_5d");
    expect(reminderKindFor(org({ subscription_expires_at: inHours(20) }), NOW)).toBe("expiring_1d");
    expect(reminderKindFor(org({ status: "suspended", subscription_expires_at: inHours(-2) }), NOW)).toBe("suspended");
  });

  it("no le escribe a quien lleva días suspendido, ni a cancelados o sin vencimiento", () => {
    expect(reminderKindFor(org({ status: "suspended", subscription_expires_at: inHours(-5 * 24) }), NOW)).toBeNull();
    expect(reminderKindFor(org({ status: "cancelled", subscription_expires_at: inHours(20) }), NOW)).toBeNull();
    expect(reminderKindFor(org({ subscription_expires_at: null }), NOW)).toBeNull();
    // Vencido pero todavía activo (la suspensión corre en la misma vuelta): nada.
    expect(reminderKindFor(org({ subscription_expires_at: inHours(-1) }), NOW)).toBeNull();
  });

  it("el correo distingue la prueba gratis y lleva el botón para pagar", () => {
    const trial = reminderEmail("expiring_5d", {
      businessName: "Barbería <A>",
      expiresAt: new Date("2026-12-10T05:00:00Z"),
      onTrial: true,
      appUrl: "https://reservas.test",
      timezone: "America/Bogota"
    });
    expect(trial.subject).toBe("Tu prueba gratis termina el 10 de diciembre");
    expect(trial.html).toContain("Barbería &lt;A&gt;");
    expect(trial.html).toContain("https://reservas.test/dashboard/settings#suscripcion");
    const suspended = reminderEmail("suspended", {
      businessName: "Barbería A",
      expiresAt: new Date("2026-12-03T05:00:00Z"),
      onTrial: false,
      appUrl: "https://reservas.test",
      timezone: "America/Bogota"
    });
    expect(suspended.subject).toBe("Tu cuenta de ReservasIA está suspendida");
  });
});

describe("envío de recordatorios", () => {
  beforeEach(() => vi.clearAllMocks());

  function mockDb(claimed: boolean, email: string | null = "dueno@test.local") {
    insforgeMockInstance = createInsforgeMock(
      {
        organizations: { data: [org({ subscription_expires_at: inHours(20) })], error: null },
        business_profiles: { data: { name: "Barbería A", email }, error: null }
      },
      { claim_subscription_reminder: { data: claimed, error: null } }
    );
  }

  it("manda el aviso una vez, registrándolo antes de enviar", async () => {
    mockDb(true);
    expect(await sendSubscriptionReminders(NOW)).toEqual({ sent: 1 });
    expect(insforgeMockInstance.database.rpc).toHaveBeenCalledWith("claim_subscription_reminder", {
      p_organization_id: "org-1",
      p_kind: "expiring_1d",
      p_period_end: inHours(20)
    });
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: "dueno@test.local", subject: "Tu suscripción vence mañana", replyTo: "facturacion@test.local" })
    );
  });

  it("si ya salió en una vuelta anterior, no lo repite", async () => {
    mockDb(false);
    expect(await sendSubscriptionReminders(NOW)).toEqual({ sent: 0 });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("sin correo en el perfil no registra ni envía nada", async () => {
    mockDb(true, null);
    expect(await sendSubscriptionReminders(NOW)).toEqual({ sent: 0 });
    expect(insforgeMockInstance.database.rpc).not.toHaveBeenCalled();
  });
});
