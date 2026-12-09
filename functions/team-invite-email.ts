// Correo de invitación al equipo de un negocio. Antes el panel lo mandaba
// directo con el SDK de InsForge; Supabase no manda correos de la app, así que
// sale por Brevo desde acá (secretos BREVO_API_KEY y MAIL_FROM_EMAIL).
//
// Solo el dueño o un admin del negocio puede pedirlo, y solo para una
// invitación pendiente que ya exista en ese negocio: así no sirve para mandar
// correos arbitrarios.
import { createUserClient } from "./_shared/backend.ts";
import { sendEmail } from "./_shared/mailer.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "POST") return jsonResponse({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  const userToken = req.headers.get("Authorization")?.replace("Bearer ", "") ?? null;
  if (!userToken) return jsonResponse({ error: { code: "UNAUTHENTICATED" } }, 401);

  const userClient = createUserClient(userToken);
  const { data: userData } = await userClient.auth.getCurrentUser();
  if (!userData?.user?.id) return jsonResponse({ error: { code: "UNAUTHENTICATED" } }, 401);

  let body: { invite_id?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: { code: "VALIDATION_ERROR" } }, 400);
  }
  if (!body.invite_id) return jsonResponse({ error: { code: "VALIDATION_ERROR" } }, 400);

  // Con el cliente del usuario: RLS solo deja ver las invitaciones de sus negocios.
  const { data: invite } = await userClient.database
    .from("organization_invites")
    .select("id, email, organization_id, status")
    .eq("id", body.invite_id)
    .maybeSingle();
  if (!invite || invite.status !== "pending") return jsonResponse({ error: { code: "NOT_FOUND" } }, 404);

  const { data: membership } = await userClient.database
    .from("organization_members")
    .select("role")
    .eq("organization_id", invite.organization_id)
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    return jsonResponse({ error: { code: "FORBIDDEN" } }, 403);
  }

  const { data: org } = await userClient.database.from("organizations").select("name").eq("id", invite.organization_id).maybeSingle();
  const orgName = escapeHtml((org?.name as string | undefined) ?? "tu negocio");
  const email = String(invite.email);
  const appUrl = (Deno.env.get("APP_URL") ?? "").replace(/\/+$/, "");
  const origin = appUrl.startsWith("https://") ? appUrl : "";
  const links = origin
    ? `<p><a href="${origin}/login">Iniciar sesión</a> &nbsp;·&nbsp; <a href="${origin}/register">Crear cuenta</a></p>`
    : "";

  const sent = await sendEmail(
    {
      to: email,
      subject: `Te invitaron a unirse a ${org?.name ?? "tu negocio"} en ReservasIA`,
      html: `<p>Te invitaron a colaborar en <strong>${orgName}</strong> dentro de ReservasIA.</p>
        <p>Para aceptar, iniciá sesión o creá una cuenta con este mismo email (<strong>${escapeHtml(email)}</strong>) y vas a ver la invitación apenas entres:</p>
        ${links}`
    },
    "team_invite_email_failed"
  );
  return jsonResponse({ email_sent: sent }, 200);
}
