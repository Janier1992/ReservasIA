import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetFakeDb } from "./stubs/fakeSupabase.js";

/**
 * send-subscription-notice: solo soporte; primero muestra a quién le llega
 * (sin enviar nada) y después manda un correo por negocio, salvo a los
 * cancelados, a los que ya pagaron más allá de la fecha y a los sin correo.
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

beforeEach(() => {
  sent.length = 0;
  resetFakeDb(
    {
      organizations: [
        { id: "org-a", name: "Barbería A", status: "active", subscription_expires_at: "2026-11-20T00:00:00Z" },
        { id: "org-b", name: "Spa B", status: "suspended", subscription_expires_at: "2026-10-01T00:00:00Z" },
        { id: "org-paid", name: "Pagó", status: "active", subscription_expires_at: "2027-01-01T00:00:00Z" },
        { id: "org-gone", name: "Cancelado", status: "cancelled", subscription_expires_at: null },
        { id: "org-noemail", name: "Sin correo", status: "active", subscription_expires_at: null }
      ],
      business_profiles: [
        { organization_id: "org-a", name: "Barbería A", email: "a@test.local" },
        { organization_id: "org-b", name: "Spa B", email: "b@test.local" },
        { organization_id: "org-paid", name: "Pagó", email: "paid@test.local" },
        { organization_id: "org-gone", name: "Cancelado", email: "gone@test.local" },
        { organization_id: "org-noemail", name: "Sin correo", email: null }
      ],
      subscription_payments: [{ id: "p1", organization_id: "org-paid", status: "confirmed" }],
      support_staff: [{ user_id: "user-support", active: true }],
      organization_members: [{ organization_id: "org-a", user_id: "user-owner", role: "owner" }]
    },
    { "token-support": "user-support", "token-owner": "user-owner" }
  );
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

async function notice(body: Record<string, unknown>, token = "token-support"): Promise<Response> {
  const mod = (await import("../../../functions/send-subscription-notice.ts")) as { default: (req: Request) => Promise<Response> };
  return mod.default(
    new Request("https://supabase.test/functions/v1/send-subscription-notice", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    })
  );
}

describe("send-subscription-notice", () => {
  it("sin dry_run explícito solo muestra los destinatarios, sin enviar", async () => {
    const res = await notice({ effective_date: "2026-12-03" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { dry_run: boolean; recipients: { email: string }[]; skipped_paid: string[]; skipped_no_email: string[] };
    expect(body.dry_run).toBe(true);
    expect(body.recipients.map((r) => r.email).sort()).toEqual(["a@test.local", "b@test.local"]);
    expect(body.skipped_paid).toEqual(["Pagó"]);
    expect(body.skipped_no_email).toEqual(["Sin correo"]);
    expect(sent).toHaveLength(0);
  });

  it("envía un correo por negocio con la fecha, los planes y el enlace para pagar", async () => {
    const res = await notice({ effective_date: "2026-12-03", dry_run: false });
    const body = (await res.json()) as { sent: number; failed: string[] };
    expect(body).toMatchObject({ sent: 2, failed: [] });
    expect(sent).toHaveLength(2);
    expect(sent.every((mail) => mail.to.length === 1)).toBe(true); // nadie ve los correos de los demás
    const mail = sent.find((m) => m.to[0].email === "a@test.local")!;
    expect(mail.subject).toBe("Desde el 3 de diciembre: tu suscripción de ReservasIA");
    expect(mail.htmlContent).toContain("Barbería A");
    expect(mail.htmlContent).toContain("$178.500");
    expect(mail.htmlContent).toContain("$82.110");
    expect(mail.htmlContent).toContain("https://reservas.test/dashboard/settings#suscripcion");
  });

  it("solo soporte lo puede usar y la fecha es obligatoria", async () => {
    expect((await notice({ effective_date: "2026-12-03", dry_run: false }, "token-owner")).status).toBe(403);
    expect((await notice({ dry_run: false })).status).toBe(400);
    expect(sent).toHaveLength(0);
  });
});
