// Edge Function: wompi-checkout
// Arma el pago en línea de la suscripción con Wompi (Nequi, PSE, tarjeta,
// Botón Bancolombia). El navegador solo dice QUÉ quiere pagar (option_id);
// el monto sale de los precios vigentes (app/src/lib/pricing.ts, empaquetado
// con esta función) y la firma de integridad se calcula acá, con el secreto
// que nunca llega al navegador. Deja una fila 'pending' en
// subscription_payments con una referencia única; la confirma el webhook
// del compute service (POST /api/webhooks/wompi) cuando Wompi avisa.
//
// Secretos de InsForge: WOMPI_PUBLIC_KEY, WOMPI_INTEGRITY_SECRET y APP_URL
// (para volver al panel). Sin las dos primeras responde 503 y el panel
// sigue ofreciendo solo el pago manual por Nequi.
import { createAdminClient, createClient } from "npm:@insforge/sdk";
import { PAYMENT_OPTIONS, WOMPI_TEST_OPTION, paymentOptionNote, withVat } from "../app/src/lib/pricing.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

const CHECKOUT_URL = "https://checkout.wompi.co/p/";
const CURRENCY = "COP";

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
}

/** Firma de integridad de Wompi: SHA-256 de <referencia><monto en centavos><moneda><secreto>. */
async function integritySignature(reference: string, amountInCents: number, secret: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${reference}${amountInCents}${CURRENCY}${secret}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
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

  let body: { organization_id?: string; option_id?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: { code: "VALIDATION_ERROR" } }, 400);
  }

  const isTestPayment = body.option_id === WOMPI_TEST_OPTION.id;
  const option = PAYMENT_OPTIONS.find((o) => o.id === body.option_id);
  if (!body.organization_id || (!option && !isTestPayment)) {
    return jsonResponse({ error: { code: "VALIDATION_ERROR", message: "organization_id y una opción de pago válida son requeridos." } }, 400);
  }

  const { data: membership } = await userClient.database
    .from("organization_members")
    .select("role")
    .eq("organization_id", body.organization_id)
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    return jsonResponse({ error: { code: "FORBIDDEN" } }, 403);
  }

  // El pago de prueba solo lo usa un administrador de soporte de ReservasIA.
  if (isTestPayment) {
    const { data: staffRow } = await userClient.database
      .from("support_staff")
      .select("role, active")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (!staffRow?.active || staffRow.role !== "admin") return jsonResponse({ error: { code: "FORBIDDEN" } }, 403);
  }

  const publicKey = Deno.env.get("WOMPI_PUBLIC_KEY") ?? "";
  const integritySecret = Deno.env.get("WOMPI_INTEGRITY_SECRET") ?? "";
  if (!publicKey || !integritySecret) {
    return jsonResponse({ error: { code: "WOMPI_NOT_CONFIGURED", message: "El pago en línea todavía no está disponible. Pagá por Nequi." } }, 503);
  }

  const amount = option ? withVat(option.amount) : WOMPI_TEST_OPTION.totalCop;
  const months = option ? option.months : WOMPI_TEST_OPTION.months;
  const note = option ? paymentOptionNote(option) : `${WOMPI_TEST_OPTION.label} (1 mes)`;
  const amountInCents = amount * 100;
  const reference = `RIA-${crypto.randomUUID()}`;

  const admin = createAdminClient({ baseUrl, apiKey: Deno.env.get("API_KEY")! });
  const { error: insertError } = await admin.database.from("subscription_payments").insert([
    {
      organization_id: body.organization_id,
      submitted_by: userData.user.id,
      provider: "wompi",
      reference,
      months,
      amount,
      amount_in_cents: amountInCents,
      note
    }
  ]);
  if (insertError) {
    console.error("wompi_checkout_insert_failed", insertError);
    return jsonResponse({ error: { code: "INTERNAL_ERROR", message: "No se pudo iniciar el pago." } }, 500);
  }

  const appUrl = (Deno.env.get("APP_URL") ?? req.headers.get("Origin") ?? "").replace(/\/+$/, "");
  const params = new URLSearchParams({
    "public-key": publicKey,
    currency: CURRENCY,
    "amount-in-cents": String(amountInCents),
    reference,
    "signature:integrity": await integritySignature(reference, amountInCents, integritySecret)
  });
  if (appUrl.startsWith("https://")) params.set("redirect-url", `${appUrl}/dashboard/settings?pago=wompi#suscripcion`);
  if (userData.user.email) params.set("customer-data:email", userData.user.email);

  return jsonResponse({ checkout_url: `${CHECKOUT_URL}?${params.toString()}`, reference, amount }, 200);
}
