import { env } from "../../config/env.js";
import { insforgeAdmin } from "../../lib/insforge.js";
import { logger } from "../../lib/logger.js";
import { sendEmail } from "../../lib/mailer.js";

/**
 * Recordatorios automáticos de la suscripción. Corren en la misma tarea
 * horaria que suspende los vencidos (subscriptionScheduler.ts):
 *
 * - expiring_5d: vence en 5 días o menos (y más de 1).
 * - expiring_1d: vence en 24 horas o menos.
 * - suspended:   la cuenta quedó suspendida por falta de pago (solo si el
 *                vencimiento fue hace poco: no se le escribe a quien lleva
 *                meses suspendido).
 *
 * Cada aviso sale una sola vez por vencimiento: claim_subscription_reminder
 * lo registra en la base antes de enviar (migración 20261203090000). Al
 * pagar cambia el vencimiento y el ciclo empieza de nuevo.
 */
export type ReminderKind = "expiring_5d" | "expiring_1d" | "suspended";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Ventana para avisar la suspensión: después de esto no se escribe más. */
const SUSPENDED_NOTICE_WINDOW_MS = 3 * DAY_MS;
const BRAND_COLOR = "#B4513A";

export interface ReminderOrganization {
  id: string;
  name: string;
  status: string;
  subscription_expires_at: string | null;
  trial_ends_at: string | null;
}

/** Qué aviso le toca ahora a un negocio, o null si ninguno. */
export function reminderKindFor(org: ReminderOrganization, now: Date): ReminderKind | null {
  if (!org.subscription_expires_at) return null;
  const msLeft = new Date(org.subscription_expires_at).getTime() - now.getTime();
  if (org.status === "suspended") return msLeft <= 0 && msLeft > -SUSPENDED_NOTICE_WINDOW_MS ? "suspended" : null;
  if (org.status !== "active" || msLeft <= 0) return null;
  if (msLeft <= DAY_MS) return "expiring_1d";
  if (msLeft <= 5 * DAY_MS) return "expiring_5d";
  return null;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function reminderEmail(
  kind: ReminderKind,
  data: { businessName: string; expiresAt: Date; onTrial: boolean; appUrl: string; timezone: string }
): { subject: string; html: string } {
  const date = data.expiresAt.toLocaleDateString("es-CO", { timeZone: data.timezone, day: "numeric", month: "long" });
  const what = data.onTrial ? "tu prueba gratis de ReservasIA" : "tu suscripción de ReservasIA";
  const copy: Record<ReminderKind, { subject: string; title: string; body: string }> = {
    expiring_5d: {
      subject: data.onTrial ? `Tu prueba gratis termina el ${date}` : `Tu suscripción vence el ${date}`,
      title: data.onTrial ? `Tu prueba gratis termina el ${date}` : `Tu suscripción vence el ${date}`,
      body: `Te recordamos que ${what} vence el <strong>${date}</strong>. Pagá antes de esa fecha para que el servicio siga funcionando sin pausas.`
    },
    expiring_1d: {
      subject: data.onTrial ? "Tu prueba gratis termina mañana" : "Tu suscripción vence mañana",
      title: "Vence mañana",
      body: `${what.charAt(0).toUpperCase()}${what.slice(1)} vence el <strong>${date}</strong>. Si no está el pago, la cuenta queda suspendida hasta que pagues.`
    },
    suspended: {
      subject: "Tu cuenta de ReservasIA está suspendida",
      title: "Tu cuenta está suspendida",
      body: `${what.charAt(0).toUpperCase()}${what.slice(1)} venció el <strong>${date}</strong> y la cuenta quedó suspendida. Apenas pagás, se reactiva al instante y recibís tu comprobante por correo.`
    }
  };
  const { subject, title, body } = copy[kind];
  const link = data.appUrl ? `${data.appUrl}/dashboard/settings#suscripcion` : "";
  const logo = data.appUrl
    ? `<img src="${escapeHtml(data.appUrl)}/icons/icon-192.png" width="44" height="44" alt="ReservasIA" style="display:block;border:0;border-radius:8px;margin-bottom:8px" />`
    : "";

  return {
    subject,
    html: `<div style="background:#f3efe9;padding:16px 0;font-family:Arial,Helvetica,sans-serif;color:#222">
  <table role="presentation" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse;background:#fff;border:1px solid #e4dcd3;border-top:6px solid ${BRAND_COLOR}">
    <tr><td style="padding:20px 20px 0">
      ${logo}
      <div style="font-size:18px;font-weight:bold;color:${BRAND_COLOR}">ReservasIA</div>
    </td></tr>
    <tr><td style="padding:12px 20px 20px;font-size:14px;line-height:1.6">
      <p style="font-size:18px;font-weight:bold;margin:0 0 8px">${escapeHtml(title)}</p>
      <p>¡Hola, <strong>${escapeHtml(data.businessName)}</strong>!</p>
      <p>${body}</p>
      <p>Pagás en 2 minutos desde <strong>Configuración → Suscripción → "Pagar en línea"</strong>, con Nequi, PSE, tarjeta o Botón Bancolombia.</p>
      ${
        link
          ? `<p style="text-align:center;margin:20px 0"><a href="${escapeHtml(link)}" style="background:${BRAND_COLOR};color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold;display:inline-block">Pagar mi suscripción</a></p>`
          : ""
      }
      <p style="font-size:12px;color:#6b625a">Si ya pagaste, ignorá este correo. Si tenés dudas, respondelo y te ayudamos.</p>
      <p>Equipo ReservasIA · Synflow IA</p>
    </td></tr>
  </table>
</div>`
  };
}

/** Manda los recordatorios que correspondan ahora. Nunca lanza. */
export async function sendSubscriptionReminders(now = new Date()): Promise<{ sent: number }> {
  const since = new Date(now.getTime() - SUSPENDED_NOTICE_WINDOW_MS).toISOString();
  const until = new Date(now.getTime() + 5 * DAY_MS).toISOString();
  const { data: orgs, error } = await insforgeAdmin.database
    .from("organizations")
    .select("id, name, status, subscription_expires_at, trial_ends_at")
    .in("status", ["active", "suspended"])
    .gte("subscription_expires_at", since)
    .lte("subscription_expires_at", until);
  if (error) {
    logger.warn({ err: error }, "subscription_reminders_load_failed");
    return { sent: 0 };
  }

  const appUrl = env.APP_URL.startsWith("https://") ? env.APP_URL.replace(/\/+$/, "") : "";
  const replyTo = (env.BILLING_EMAIL || env.ALERT_EMAIL).split(",")[0]?.trim() || undefined;
  let sent = 0;
  for (const org of (orgs ?? []) as ReminderOrganization[]) {
    const kind = reminderKindFor(org, now);
    if (!kind) continue;
    try {
      const { data: profile } = await insforgeAdmin.database
        .from("business_profiles")
        .select("name, email")
        .eq("organization_id", org.id)
        .maybeSingle();
      const email = (profile as { email?: string | null } | null)?.email?.trim();
      if (!email) continue;

      const { data: claimed, error: claimError } = await insforgeAdmin.database.rpc("claim_subscription_reminder", {
        p_organization_id: org.id,
        p_kind: kind,
        p_period_end: org.subscription_expires_at
      });
      if (claimError) {
        logger.warn({ organizationId: org.id, kind, err: claimError }, "subscription_reminder_claim_failed");
        continue;
      }
      if (claimed !== true) continue; // ya salió en una vuelta anterior

      const expiresAt = new Date(org.subscription_expires_at!);
      const onTrial = !!org.trial_ends_at && expiresAt.getTime() <= new Date(org.trial_ends_at).getTime();
      const businessName = (profile as { name?: string | null }).name?.trim() || org.name;
      const result = await sendEmail({
        to: email,
        ...reminderEmail(kind, { businessName, expiresAt, onTrial, appUrl, timezone: env.DEFAULT_TIMEZONE }),
        ...(replyTo ? { replyTo } : {})
      });
      if (result.ok) {
        sent += 1;
        logger.info({ organizationId: org.id, kind }, "subscription_reminder_sent");
      } else {
        logger.warn({ organizationId: org.id, kind, provider: result.provider, reason: result.error }, "subscription_reminder_email_failed");
      }
    } catch (err) {
      logger.warn({ organizationId: org.id, kind, err: err instanceof Error ? err.message : String(err) }, "subscription_reminder_failed");
    }
  }
  return { sent };
}
