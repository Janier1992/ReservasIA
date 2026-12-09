import { env } from "../config/env.js";

/**
 * Envío de correos transaccionales (confirmaciones de reserva y alertas).
 *
 * Los correos salen por la API web de Brevo (BREVO_API_KEY y MAIL_FROM_EMAIL):
 * Supabase no envía correos de la aplicación (solo los de inicio de sesión) y
 * Railway bloquea SMTP en sus planes básicos, así que una API por HTTPS es lo
 * que funciona en todos los casos. Sin Brevo configurado no sale nada y se
 * informa. Nunca lanza: devuelve { ok, error } para que quien llama decida.
 */
export interface OutgoingEmail {
  to: string | string[];
  subject: string;
  html: string;
  replyTo?: string;
}

export type MailProvider = "brevo" | "none";

export interface SendResult {
  ok: boolean;
  provider: MailProvider;
  /** Motivo de la falla, sin datos del destinatario. */
  error?: string;
}

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
const BREVO_TIMEOUT_MS = 10_000;

export function activeMailProvider(): MailProvider {
  return env.BREVO_API_KEY && env.MAIL_FROM_EMAIL ? "brevo" : "none";
}

export async function sendEmail(email: OutgoingEmail): Promise<SendResult> {
  if (activeMailProvider() === "brevo") return sendWithBrevo(email);
  return { ok: false, provider: "none", error: "Correo no configurado: faltan BREVO_API_KEY y MAIL_FROM_EMAIL" };
}

async function sendWithBrevo(email: OutgoingEmail): Promise<SendResult> {
  const recipients = (Array.isArray(email.to) ? email.to : [email.to]).map((address) => ({ email: address }));
  try {
    const res = await fetch(BREVO_URL, {
      method: "POST",
      headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: env.MAIL_FROM_EMAIL, name: env.MAIL_FROM_NAME },
        to: recipients,
        subject: email.subject,
        htmlContent: email.html,
        ...(email.replyTo ? { replyTo: { email: email.replyTo } } : {})
      }),
      signal: AbortSignal.timeout(BREVO_TIMEOUT_MS)
    });
    if (res.ok) return { ok: true, provider: "brevo" };
    // Brevo responde { code, message } (p. ej. "unauthorized", remitente sin verificar).
    const body = (await res.json().catch(() => null)) as { code?: string; message?: string } | null;
    return { ok: false, provider: "brevo", error: `HTTP ${res.status}${body?.code ? ` ${body.code}` : ""}: ${body?.message ?? "sin detalle"}`.slice(0, 300) };
  } catch (err) {
    return { ok: false, provider: "brevo", error: err instanceof Error ? err.message : String(err) };
  }
}
