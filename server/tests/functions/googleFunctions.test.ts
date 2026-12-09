import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb } from "./stubs/fakeSupabase.js";

/**
 * google-oauth-start y google-disconnect sin la librería googleapis (Supabase
 * no logra empaquetarla): la URL de autorización y la revocación del token
 * tienen que ser las mismas que armaba googleapis.
 */
const ORG = "11111111-1111-4111-8111-111111111111";
const ENV: Record<string, string> = {
  SUPABASE_URL: "https://supabase.test",
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "admin-key",
  GOOGLE_CLIENT_ID: "client-id",
  GOOGLE_REDIRECT_URI: "https://api.test/api/integrations/google/callback",
  OAUTH_STATE_SECRET: "secreto-de-prueba-oauth",
  INTEGRATIONS_ENCRYPTION_KEY: "clave-de-prueba-integraciones"
};
const fetchMock = vi.fn(async () => new Response("", { status: 200 }));

beforeEach(() => {
  resetFakeDb(
    {
      organizations: [{ id: ORG, name: "Negocio A" }],
      organization_members: [{ organization_id: ORG, user_id: "user-owner", role: "owner" }],
      integrations: [{ organization_id: ORG, provider: "google_calendar", status: "connected", credentials: { access_token: "tok-google" } }]
    },
    { "token-owner": "user-owner" }
  );
  vi.stubGlobal("Deno", { env: { get: (key: string) => ENV[key] } });
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function call(name: string, init: RequestInit, query = ""): Promise<Response> {
  const mod = (await import(`../../../functions/${name}.ts`)) as { default: (req: Request) => Promise<Response> };
  return mod.default(new Request(`https://supabase.test/functions/v1/${name}${query}`, init));
}

describe("google-oauth-start", () => {
  it("devuelve la URL de autorización de Google con los mismos parámetros que googleapis", async () => {
    const res = await call("google-oauth-start", { method: "GET", headers: { Authorization: "Bearer token-owner" } }, `?organization_id=${ORG}`);
    expect(res.status).toBe(200);
    const url = new URL(((await res.json()) as { url: string }).url);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      access_type: "offline",
      prompt: "consent",
      scope: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email",
      response_type: "code",
      client_id: "client-id",
      redirect_uri: "https://api.test/api/integrations/google/callback"
    });
    expect(url.searchParams.get("state")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("google-disconnect", () => {
  it("revoca el token en Google y deja la integración desconectada", async () => {
    const res = await call("google-disconnect", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-owner" },
      body: JSON.stringify({ organization_id: ORG })
    });
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/revoke");
    expect(init.method).toBe("POST");
    expect(String(init.body)).toBe("token=tok-google");
    expect(fakeDb.writes).toContainEqual(expect.objectContaining({ table: "integrations", op: "update" }));
  });
});
