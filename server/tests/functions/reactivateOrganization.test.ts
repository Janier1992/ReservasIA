import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb } from "./stubs/fakeSupabase.js";

/**
 * reactivate-organization: soporte reactiva con un plazo de gracia; el
 * negocio queda activo hasta el fin del día elegido en Colombia, queda la
 * nota de soporte y el negocio recibe el correo con el plazo.
 */

const ENV: Record<string, string> = {
  SUPABASE_URL: "https://supabase.test",
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "admin-key",
  APP_URL: "https://reservas.test",
  BREVO_API_KEY: "brevo-key",
  MAIL_FROM_EMAIL: "hola@reservas.test"
};
const sent: { to: { email: string }[]; subject: string; htmlContent: string }[] = [];
const bogotaDate = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Bogota" });

function seed(expiresAt: string | null, email: string | null = "dueno@test.local") {
  resetFakeDb(
    {
      organizations: [{ id: "org-1", name: "Barbería A", status: "suspended", subscription_expires_at: expiresAt }],
      business_profiles: [{ organization_id: "org-1", name: "Barbería A", email }],
      support_staff: [{ user_id: "user-support", active: true }],
      organization_members: [{ organization_id: "org-1", user_id: "user-owner", role: "owner" }],
      support_notes: []
    },
    { "token-support": "user-support", "token-owner": "user-owner" }
  );
}

beforeEach(() => {
  sent.length = 0;
  seed("2026-12-03T05:00:00Z");
  vi.stubGlobal("Deno", { env: { get: (key: string) => ENV[key] } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return new Response("{}", { status: 201 });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function reactivate(body: Record<string, unknown>, token = "token-support"): Promise<Response> {
  const mod = (await import("../../../functions/reactivate-organization.ts")) as { default: (req: Request) => Promise<Response> };
  return mod.default(
    new Request("https://supabase.test/functions/v1/reactivate-organization", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ organization_id: "org-1", ...body })
    })
  );
}

describe("reactivate-organization", () => {
  it("reactiva hasta el fin del día elegido, deja la nota y avisa por correo", async () => {
    const graceDate = bogotaDate(3);
    const res = await reactivate({ grace_date: graceDate });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { expires_at: string; email_sent: boolean; keeps_paid_period: boolean };
    expect(body.expires_at).toBe(new Date(`${graceDate}T23:59:59-05:00`).toISOString());
    expect(body).toMatchObject({ email_sent: true, keeps_paid_period: false });

    const update = fakeDb.writes.find((w) => w.table === "organizations" && w.op === "update");
    expect(update?.payload).toEqual({ status: "active", subscription_expires_at: body.expires_at });
    const note = fakeDb.writes.find((w) => w.table === "support_notes" && w.op === "insert");
    expect(JSON.stringify(note?.payload)).toContain("plazo de gracia");

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual([{ email: "dueno@test.local" }]);
    expect(sent[0].subject).toMatch(/^Tu cuenta está activa: tenés hasta el /);
    expect(sent[0].htmlContent).toContain("https://reservas.test/dashboard/settings#suscripcion");
  });

  it("no acorta un vencimiento ya pagado y lo dice en el correo", async () => {
    seed("2027-02-01T05:00:00Z");
    const body = (await (await reactivate({ grace_date: bogotaDate(1) })).json()) as { expires_at: string; keeps_paid_period: boolean };
    expect(body).toMatchObject({ expires_at: "2027-02-01T05:00:00.000Z", keeps_paid_period: true });
    expect(sent[0].subject).toBe("Tu cuenta de ReservasIA está activa de nuevo");
  });

  it("sin correo en el perfil reactiva igual y lo informa", async () => {
    seed(null, null);
    const body = (await (await reactivate({ grace_date: bogotaDate(2) })).json()) as { email_sent: boolean };
    expect(body.email_sent).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("rechaza fechas pasadas o de más de 30 días sin tocar nada", async () => {
    expect((await reactivate({ grace_date: bogotaDate(-1) })).status).toBe(400);
    expect((await reactivate({ grace_date: bogotaDate(31) })).status).toBe(400);
    expect(fakeDb.writes).toHaveLength(0);
  });

  it("solo soporte puede reactivar", async () => {
    expect((await reactivate({ grace_date: bogotaDate(2) }, "token-owner")).status).toBe(403);
    expect(fakeDb.writes).toHaveLength(0);
  });
});
