// Edge Function: reactivate-organization
// Soporte reactiva un negocio suspendido con un plazo de gracia para pagar
// (1, 2, 3 días u otra fecha, hasta 30 días; ver app/src/lib/gracePeriod.ts).
// En un solo paso: deja el negocio activo con el vencimiento al final del
// día elegido en Colombia, registra una nota de soporte y le avisa al
// negocio por correo hasta cuándo tiene para pagar. Si no paga, la tarea
// horaria del server lo vuelve a suspender y le llegan los recordatorios.
import { createAdminClient, createClient } from "npm:@insforge/sdk";
import { sendEmail } from "./_shared/mailer.ts";
import { formatGraceDate, graceDateError, reactivationExpiresAt } from "../app/src/lib/gracePeriod.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

const BRAND_COLOR = "#B4513A";

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function reactivatedEmail(businessName: string, until: string, keepsPaidPeriod: boolean, appUrl: string) {
  const link = appUrl ? `${appUrl}/dashboard/settings#suscripcion` : "";
  const body = keepsPaidPeriod
    ? `<p>Tu cuenta de ReservasIA está <strong>activa de nuevo</strong> hasta el <strong>${until}</strong>. El agente y las reservas ya funcionan normalmente.</p>`
    : `<p>Reactivamos tu cuenta de ReservasIA para que puedas ponerte al día: el agente y las reservas ya funcionan normalmente.</p>
       <p>Tenés plazo para pagar hasta el <strong>${until} a las 11:59 p. m.</strong> Si para entonces no está el pago, la cuenta se vuelve a suspender.</p>`;
  return {
    subject: keepsPaidPeriod ? "Tu cuenta de ReservasIA está activa de nuevo" : `Tu cuenta está activa: tenés hasta el ${until} para pagar`,
    html: `<div style="background:#f3efe9;padding:16px 0;font-family:Arial,Helvetica,sans-serif;color:#222">
  <table role="presentation" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse;background:#fff;border:1px solid #e4dcd3;border-top:6px solid ${BRAND_COLOR}">
    <tr><td style="padding:20px 20px 0">
      ${appUrl ? `<img src="${escapeHtml(appUrl)}/icons/icon-192.png" width="44" height="44" alt="ReservasIA" style="display:block;border:0;border-radius:8px;margin-bottom:8px" />` : ""}
      <div style="font-size:18px;font-weight:bold;color:${BRAND_COLOR}">ReservasIA</div>
    </td></tr>
    <tr><td style="padding:12px 20px 20px;font-size:14px;line-height:1.6">
      <p style="font-size:18px;font-weight:bold;margin:0 0 8px">Tu cuenta está activa de nuevo</p>
      <p>¡Hola, <strong>${escapeHtml(businessName)}</strong>!</p>
      ${body}
      ${
        keepsPaidPeriod
          ? ""
          : `<p>Pagás en 2 minutos desde <strong>Configuración → Suscripción → "Pagar en línea"</strong>, con Nequi, PSE, tarjeta o Botón Bancolombia.</p>
      ${
        link
          ? `<p style="text-align:center;margin:20px 0"><a href="${escapeHtml(link)}" style="background:${BRAND_COLOR};color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold;display:inline-block">Pagar mi suscripción</a></p>`
          : ""
      }`
      }
      <p>Si tenés dudas, respondé este correo y te ayudamos.</p>
      <p>Equipo ReservasIA · Synflow IA</p>
    </td></tr>
  </table>
</div>`
  };
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "POST") return jsonResponse({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);

  const baseUrl = Deno.env.get("INSFORGE_BASE_URL")!;
  const userToken = req.headers.get("Authorization")?.replace("Bearer ", "") ?? null;
  if (!userToken) return jsonResponse({ error: { code: "UNAUTHENTICATED" } }, 401);

  const userClient = createClient({ baseUrl, accessToken: userToken });
  const { data: userData } = await userClient.auth.getCurrentUser();
  if (!userData?.user?.id) return jsonResponse({ error: { code: "UNAUTHENTICATED" } }, 401);

  const { data: staffRow } = await userClient.database
    .from("support_staff")
    .select("active")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (!staffRow?.active) return jsonResponse({ error: { code: "FORBIDDEN" } }, 403);

  let body: { organization_id?: string; grace_date?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: { code: "VALIDATION_ERROR" } }, 400);
  }
  const dateError = body.grace_date ? graceDateError(body.grace_date) : "Elegí una fecha.";
  if (!body.organization_id || dateError) {
    return jsonResponse({ error: { code: "VALIDATION_ERROR", message: dateError ?? "organization_id es requerido." } }, 400);
  }

  const admin = createAdminClient({ baseUrl, apiKey: Deno.env.get("API_KEY")! });
  const { data: org } = await admin.database
    .from("organizations")
    .select("id, name, status, subscription_expires_at")
    .eq("id", body.organization_id)
    .maybeSingle();
  if (!org) return jsonResponse({ error: { code: "NOT_FOUND" } }, 404);
  if (org.status === "cancelled") {
    return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "El negocio está cancelado." } }, 400);
  }

  const expiresAt = reactivationExpiresAt(body.grace_date!, org.subscription_expires_at ?? null);
  const keepsPaidPeriod = !!org.subscription_expires_at && expiresAt.getTime() === new Date(org.subscription_expires_at).getTime();
  const { error: updateError } = await admin.database
    .from("organizations")
    .update({ status: "active", subscription_expires_at: expiresAt.toISOString() })
    .eq("id", org.id);
  if (updateError) {
    console.error("reactivate_organization_failed", updateError);
    return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "No se pudo reactivar el negocio." } }, 500);
  }

  const until = formatGraceDate(expiresAt);
  // La nota y el correo son de mejor esfuerzo: el negocio ya quedó activo.
  await admin.database.from("support_notes").insert([
    {
      organization_id: org.id,
      author_user_id: userData.user.id,
      note: keepsPaidPeriod
        ? `Reactivado. Conserva su vencimiento pagado (${until}).`
        : `Reactivado con plazo de gracia para pagar hasta el ${until}, 11:59 p. m.`
    }
  ]);

  const { data: profile } = await admin.database
    .from("business_profiles")
    .select("name, email")
    .eq("organization_id", org.id)
    .maybeSingle();
  const email = (profile?.email as string | null | undefined)?.trim();
  let emailSent = false;
  if (email) {
    const appUrl = (Deno.env.get("APP_URL") ?? "").replace(/\/+$/, "");
    emailSent = await sendEmail(
      admin,
      { to: email, ...reactivatedEmail((profile?.name as string | null)?.trim() || org.name, until, keepsPaidPeriod, appUrl.startsWith("https://") ? appUrl : "") },
      "reactivate_organization_email_failed"
    );
  }

  return jsonResponse({ expires_at: expiresAt.toISOString(), keeps_paid_period: keepsPaidPeriod, email_sent: emailSent }, 200);
}
