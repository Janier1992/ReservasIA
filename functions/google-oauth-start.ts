// Edge Function: google-oauth-start
// Devuelve la URL de consentimiento de Google OAuth para conectar Google
// Calendar. El `state` va firmado con HMAC (OAUTH_STATE_SECRET) para que
// el callback (manejado por el compute service, no por una Edge Function,
// ver PRP) pueda confiar en qué organización inició el flujo sin volver a
// pedir autenticación (Google redirige el navegador directo al backend).
import { createUserClient } from "./_shared/backend.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const SCOPES = ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/userinfo.email"];

async function signState(organizationId: string, secret: string): Promise<string> {
  const payload = JSON.stringify({ organizationId, ts: Date.now(), nonce: crypto.randomUUID() });
  const encoded = btoa(payload).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded));
  const signature = btoa(String.fromCharCode(...new Uint8Array(signatureBuffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  return `${encoded}.${signature}`;
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "GET") return jsonResponse({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  const userToken = req.headers.get("Authorization")?.replace("Bearer ", "") ?? null;
  if (!userToken) return jsonResponse({ error: { code: "UNAUTHENTICATED" } }, 401);

  const userClient = createUserClient(userToken);
  const { data: userData } = await userClient.auth.getCurrentUser();
  if (!userData?.user?.id) return jsonResponse({ error: { code: "UNAUTHENTICATED" } }, 401);

  const url = new URL(req.url);
  const organizationId = url.searchParams.get("organization_id");
  if (!organizationId) return jsonResponse({ error: { code: "VALIDATION_ERROR" } }, 400);

  const { data: membership } = await userClient.database
    .from("organization_members")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", userData.user.id)
    .maybeSingle();

  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    return jsonResponse({ error: { code: "FORBIDDEN" } }, 403);
  }

  const state = await signState(organizationId, Deno.env.get("OAUTH_STATE_SECRET")!);
  // La misma URL que arma googleapis (generateAuthUrl), sin cargar esa librería:
  // es tan grande que Supabase no logra empaquetar la función con ella.
  const authUrl = new URL(GOOGLE_AUTH_URL);
  authUrl.search = new URLSearchParams({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES.join(" "),
    state,
    response_type: "code",
    client_id: Deno.env.get("GOOGLE_CLIENT_ID") ?? "",
    redirect_uri: Deno.env.get("GOOGLE_REDIRECT_URI") ?? ""
  }).toString();

  return jsonResponse({ url: authUrl.toString() }, 200);
}
