import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetFakeDb } from "./stubs/fakeSupabase.js";

/**
 * team-invite-email: el correo de invitación al equipo sale por Brevo, solo
 * para una invitación pendiente del negocio, y nunca a otra dirección.
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const ENV: Record<string, string> = {
  SUPABASE_URL: "https://supabase.test",
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "admin-key",
  BREVO_API_KEY: "brevo-key",
  MAIL_FROM_EMAIL: "hola@reservasia.test",
  APP_URL: "https://app.reservasia.test"
};
const fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));

beforeEach(() => {
  resetFakeDb(
    {
      organizations: [{ id: ORG, name: "Barbería <Uno>" }],
      organization_members: [{ organization_id: ORG, user_id: "user-owner", role: "owner" }],
      organization_invites: [
        { id: "inv-1", organization_id: ORG, email: "nuevo@test.local", role: "staff", status: "pending" },
        { id: "inv-2", organization_id: ORG, email: "viejo@test.local", role: "staff", status: "accepted" }
      ]
    },
    { "token-owner": "user-owner" }
  );
  vi.stubGlobal("Deno", { env: { get: (key: string) => ENV[key] } });
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function invite(inviteId: string): Promise<Response> {
  const mod = (await import("../../../functions/team-invite-email.ts")) as { default: (req: Request) => Promise<Response> };
  return mod.default(
    new Request("https://supabase.test/functions/v1/team-invite-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-owner" },
      body: JSON.stringify({ invite_id: inviteId })
    })
  );
}

describe("team-invite-email", () => {
  it("manda la invitación por Brevo al correo invitado, con el nombre del negocio escapado", async () => {
    const res = await invite("inv-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email_sent: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    const body = JSON.parse(String(init.body));
    expect(body.to).toEqual([{ email: "nuevo@test.local" }]);
    expect(body.htmlContent).toContain("Barbería &lt;Uno&gt;");
    expect(body.htmlContent).toContain("https://app.reservasia.test/register");
  });

  it("no manda nada para una invitación que ya no está pendiente o no existe", async () => {
    expect((await invite("inv-2")).status).toBe(404);
    expect((await invite("inv-x")).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
