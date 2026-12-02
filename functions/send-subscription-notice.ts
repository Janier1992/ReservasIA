// Edge Function: send-subscription-notice
// Soporte avisa por correo a todos los negocios que, desde una fecha, el
// servicio exige la suscripción al día: sin pago, la cuenta se suspende
// (server/src/services/subscription) hasta pagar en Configuración →
// Suscripción.
//
// Dos pasos desde /soporte: primero dry_run (devuelve los destinatarios sin
// enviar nada) y después el envío. Un correo por negocio, al correo de su
// perfil, para no exponer las direcciones de los demás. No se avisa a los
// negocios cancelados ni a los que ya pagaron más allá de esa fecha.
import { createAdminClient, createClient } from "npm:@insforge/sdk";
import { sendEmail } from "./_shared/mailer.ts";
import {
  ANNUAL_FREE_MONTHS,
  ANNUAL_PRICE_COP,
  MANAGEMENT_ANNUAL_PRICE_COP,
  MANAGEMENT_MONTHLY_PRICE_COP,
  MONTHLY_PRICE_COP,
  PLAN_NAMES,
  formatCop,
  withVat
} from "../app/src/lib/pricing.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

const BRAND_COLOR = "#B4513A";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Colombia no tiene horario de verano: la medianoche es siempre -05:00. */
const BOGOTA_OFFSET = "-05:00";

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

interface Recipient {
  organizationId: string;
  name: string;
  email: string;
}

export function noticeEmail(businessName: string, effectiveDate: Date, appUrl: string): { subject: string; html: string } {
  const longDate = effectiveDate.toLocaleDateString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "long" });
  const link = appUrl ? `${appUrl}/dashboard/settings#suscripcion` : "";
  const planRow = (plan: string, monthly: number, annual: number) =>
    `<tr>
      <td style="padding:8px 10px;border-bottom:1px solid #e4dcd3;font-size:13px">${escapeHtml(plan)}</td>
      <td style="padding:8px 10px;border-bottom:1px solid #e4dcd3;font-size:13px;text-align:right;white-space:nowrap">${formatCop(withVat(monthly))}</td>
      <td style="padding:8px 10px;border-bottom:1px solid #e4dcd3;font-size:13px;text-align:right;white-space:nowrap">${formatCop(withVat(annual))}</td>
    </tr>`;
  const th = (label: string, align = "left") =>
    `<th style="padding:8px 10px;background:${BRAND_COLOR};color:#fff;font-size:12px;text-align:${align}">${label}</th>`;

  return {
    subject: `Desde el ${longDate}: tu suscripción de ReservasIA`,
    html: `<div style="background:#f3efe9;padding:16px 0;font-family:Arial,Helvetica,sans-serif;color:#222">
  <table role="presentation" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse;background:#fff;border:1px solid #e4dcd3;border-top:6px solid ${BRAND_COLOR}">
    <tr><td style="padding:20px 20px 0">
      ${appUrl ? `<img src="${escapeHtml(appUrl)}/icons/icon-192.png" width="44" height="44" alt="ReservasIA" style="display:block;border:0;border-radius:8px;margin-bottom:8px" />` : ""}
      <div style="font-size:18px;font-weight:bold;color:${BRAND_COLOR}">ReservasIA</div>
    </td></tr>
    <tr><td style="padding:12px 20px;font-size:14px;line-height:1.6">
      <p>¡Hola, <strong>${escapeHtml(businessName)}</strong>!</p>
      <p>Gracias por usar ReservasIA durante este tiempo. Te contamos que <strong>desde el ${longDate} a las 12:00 a. m.</strong> el servicio funciona con la suscripción al día.</p>
      <p>Si para esa fecha no está el pago, tu cuenta queda <strong>suspendida</strong> hasta que pagues. Apenas pagás, se reactiva al instante y recibís tu comprobante por correo.</p>
      <p style="margin-bottom:6px"><strong>Planes (IVA incluido):</strong></p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e4dcd3">
        <tr>${th("Plan")}${th("Mensual", "right")}${th("Anual", "right")}</tr>
        ${planRow(PLAN_NAMES.complete, MONTHLY_PRICE_COP, ANNUAL_PRICE_COP)}
        ${planRow(PLAN_NAMES.management, MANAGEMENT_MONTHLY_PRICE_COP, MANAGEMENT_ANNUAL_PRICE_COP)}
      </table>
      <p style="font-size:12px;color:#6b625a">El plan anual te regala ${ANNUAL_FREE_MONTHS} meses. Si todavía no pagaste la activación, el panel te muestra la opción de mensualidad con activación.</p>
      <p style="margin-bottom:6px"><strong>Cómo pagar (2 minutos):</strong></p>
      <ol style="margin-top:0;padding-left:20px">
        <li>Entrá al panel de ReservasIA → <strong>Configuración → Suscripción</strong>.</li>
        <li>Elegí tu plan y tocá <strong>"Pagar en línea"</strong>: Nequi, PSE, tarjeta o Botón Bancolombia, con Wompi de Bancolombia.</li>
      </ol>
      ${
        link
          ? `<p style="text-align:center;margin:20px 0"><a href="${escapeHtml(link)}" style="background:${BRAND_COLOR};color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold;display:inline-block">Pagar mi suscripción</a></p>`
          : ""
      }
      <p>Si tenés alguna duda, respondé este correo y te ayudamos.</p>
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

  let body: { effective_date?: string; dry_run?: boolean };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: { code: "VALIDATION_ERROR" } }, 400);
  }
  const effectiveDate = body.effective_date && DATE_PATTERN.test(body.effective_date) ? new Date(`${body.effective_date}T00:00:00${BOGOTA_OFFSET}`) : null;
  if (!effectiveDate || Number.isNaN(effectiveDate.getTime())) {
    return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "effective_date (AAAA-MM-DD) es requerido." } }, 400);
  }
  const dryRun = body.dry_run !== false;

  const admin = createAdminClient({ baseUrl, apiKey: Deno.env.get("API_KEY")! });
  const [{ data: orgs, error: orgsError }, { data: profiles }, { data: confirmed }] = await Promise.all([
    admin.database.from("organizations").select("id, name, status, subscription_expires_at"),
    admin.database.from("business_profiles").select("organization_id, name, email"),
    admin.database.from("subscription_payments").select("organization_id").eq("status", "confirmed")
  ]);
  if (orgsError) {
    console.error("subscription_notice_load_failed", orgsError);
    return jsonResponse({ error: { code: "INTERNAL_ERROR" } }, 500);
  }

  const profileByOrg = new Map(
    ((profiles ?? []) as { organization_id: string; name: string | null; email: string | null }[]).map((p) => [p.organization_id, p])
  );
  const paidOrgs = new Set(((confirmed ?? []) as { organization_id: string }[]).map((p) => p.organization_id));

  const recipients: Recipient[] = [];
  const skippedPaid: string[] = [];
  const skippedNoEmail: string[] = [];
  for (const org of (orgs ?? []) as { id: string; name: string; status: string; subscription_expires_at: string | null }[]) {
    if (org.status === "cancelled") continue;
    const profile = profileByOrg.get(org.id);
    const name = profile?.name?.trim() || org.name;
    // Ya pagó y su servicio sigue vigente después de la fecha: no le toca.
    if (paidOrgs.has(org.id) && org.subscription_expires_at && new Date(org.subscription_expires_at) > effectiveDate) {
      skippedPaid.push(name);
      continue;
    }
    const email = profile?.email?.trim();
    if (!email) {
      skippedNoEmail.push(name);
      continue;
    }
    recipients.push({ organizationId: org.id, name, email });
  }

  const summary = {
    recipients: recipients.map((r) => ({ name: r.name, email: r.email })),
    skipped_paid: skippedPaid,
    skipped_no_email: skippedNoEmail
  };
  if (dryRun) return jsonResponse({ dry_run: true, ...summary }, 200);

  const appUrl = (Deno.env.get("APP_URL") ?? "").replace(/\/+$/, "");
  const failed: string[] = [];
  for (const recipient of recipients) {
    const ok = await sendEmail(admin, { to: recipient.email, ...noticeEmail(recipient.name, effectiveDate, appUrl.startsWith("https://") ? appUrl : "") }, "subscription_notice_failed");
    if (!ok) failed.push(recipient.name);
  }
  console.log("subscription_notice_sent", { sent: recipients.length - failed.length, failed: failed.length, by: userData.user.id });
  return jsonResponse({ dry_run: false, ...summary, sent: recipients.length - failed.length, failed }, 200);
}
