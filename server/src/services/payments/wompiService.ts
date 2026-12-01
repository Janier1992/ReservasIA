import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { insforgeAdmin } from "../../lib/insforge.js";
import { logger } from "../../lib/logger.js";
import { reportCriticalFailure } from "../../lib/alerts.js";
import { sendEmail } from "../../lib/mailer.js";

/**
 * Avisos de Wompi sobre los pagos en línea de la suscripción (ver
 * migrations/20261129090000_wompi-online-payments.sql y
 * functions/wompi-checkout.ts para el resto del flujo).
 *
 * Wompi firma cada evento: signature.checksum es el SHA-256 de los valores
 * de signature.properties (tomados de `data`), seguidos del timestamp y del
 * secreto de eventos. Solo con la firma válida se toca la base.
 */
export interface WompiEvent {
  event?: string;
  data?: { transaction?: WompiTransaction };
  signature?: { properties?: string[]; checksum?: string };
  timestamp?: number;
  environment?: string;
}

export interface WompiTransaction {
  id?: string;
  status?: string;
  reference?: string;
  amount_in_cents?: number;
  payment_method_type?: string;
}

/** Estados en los que Wompi ya no cambia la transacción. PENDING se ignora: llega otro aviso. */
const FINAL_STATUSES = new Set(["APPROVED", "DECLINED", "VOIDED", "ERROR"]);

function valueAt(data: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => (value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined), data);
}

export function verifyWompiEventSignature(event: WompiEvent, secret: string): boolean {
  const properties = event.signature?.properties;
  const checksum = event.signature?.checksum;
  if (!secret || !Array.isArray(properties) || properties.length === 0 || typeof checksum !== "string" || event.timestamp == null) {
    return false;
  }
  const concatenated = properties.map((p) => String(valueAt(event.data, p) ?? "")).join("") + String(event.timestamp) + secret;
  const expected = crypto.createHash("sha256").update(concatenated).digest("hex");
  const given = Buffer.from(checksum.toLowerCase());
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}

export type WompiEventOutcome =
  | "ignored"
  | "ignored_test"
  | "confirmed"
  | "rejected"
  | "already_processed"
  | "amount_mismatch"
  | "not_found";

/**
 * Aplica el resultado de una transacción ya validada. Idempotente: la base
 * aplica cada referencia una sola vez (apply_online_subscription_payment).
 * Lanza si la base falla, para que el webhook responda 500 y Wompi reintente.
 */
export async function handleWompiEvent(event: WompiEvent): Promise<WompiEventOutcome> {
  const transaction = event.data?.transaction;
  if (event.event !== "transaction.updated" || !transaction?.reference || !transaction.status || !FINAL_STATUSES.has(transaction.status)) {
    return "ignored";
  }

  // En Sandbox Wompi aprueba cualquier tarjeta de prueba: ese aviso no puede
  // extender una suscripción real salvo que se active a propósito para probar.
  // El pago queda pendiente y desaparece del historial del negocio a las 24 h.
  if (event.environment === "test" && !env.WOMPI_ACCEPT_TEST_EVENTS) {
    logger.warn({ reference: transaction.reference, transactionId: transaction.id, status: transaction.status }, "wompi_test_event_ignored");
    return "ignored_test";
  }

  const { data, error } = await insforgeAdmin.database.rpc("apply_online_subscription_payment", {
    p_reference: transaction.reference,
    p_transaction_id: transaction.id ?? null,
    p_status: transaction.status,
    p_amount_in_cents: transaction.amount_in_cents ?? null
  });
  if (error) throw new Error(`apply_online_subscription_payment: ${(error as { message?: string }).message ?? "error"}`);

  const result = data as { result: WompiEventOutcome; organization_id?: string; months?: number; subscription_expires_at?: string };
  const logContext = { reference: transaction.reference, transactionId: transaction.id, status: transaction.status, organizationId: result.organization_id };
  logger.info({ ...logContext, outcome: result.result }, "wompi_event_applied");

  if (result.result === "amount_mismatch") {
    reportCriticalFailure("wompi_payment", new Error(`Referencia ${transaction.reference}: Wompi cobró ${transaction.amount_in_cents} centavos`));
  } else if (result.result === "not_found") {
    // Pagos de otra integración o de pruebas en la misma cuenta de Wompi.
    logger.warn(logContext, "wompi_event_unknown_reference");
  } else if (result.result === "confirmed" && result.organization_id) {
    await notifyOwner(result.organization_id, result.subscription_expires_at ?? null);
  }
  return result.result;
}

/** Correo al negocio con el nuevo vencimiento. Mejor esfuerzo: el pago ya quedó aplicado. */
async function notifyOwner(organizationId: string, expiresAt: string | null): Promise<void> {
  try {
    const { data: profile } = await insforgeAdmin.database
      .from("business_profiles")
      .select("name, email")
      .eq("organization_id", organizationId)
      .maybeSingle();
    const to = (profile as { email?: string | null } | null)?.email?.trim();
    if (!to) return;
    const name = (profile as { name?: string | null }).name ?? "tu negocio";
    const until = expiresAt ? new Date(expiresAt).toLocaleDateString("es-CO", { timeZone: env.DEFAULT_TIMEZONE }) : null;
    const result = await sendEmail({
      to,
      subject: "Pago recibido — ReservasIA",
      html: `<p>¡Hola! Recibimos el pago en línea de la suscripción de ReservasIA para <strong>${escapeHtml(name)}</strong>.</p>
        ${until ? `<p>Tu servicio queda activo hasta el <strong>${until}</strong>.</p>` : ""}
        <p>Gracias por confiar en nosotros.</p>`
    });
    if (!result.ok) logger.warn({ organizationId, provider: result.provider, reason: result.error }, "wompi_payment_email_failed");
  } catch (err) {
    logger.warn({ organizationId, err: err instanceof Error ? err.message : String(err) }, "wompi_payment_email_failed");
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
