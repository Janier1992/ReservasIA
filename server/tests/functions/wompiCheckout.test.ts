import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, resetFakeDb } from "./stubs/fakeInsforge.js";

/**
 * wompi-checkout: el monto sale de los precios vigentes (nunca del
 * navegador), la firma de integridad usa el secreto del servidor y queda
 * registrada una referencia pendiente con los meses que paga.
 */

const ORG = "11111111-1111-4111-8111-111111111111";
const BASE_ENV: Record<string, string> = {
  INSFORGE_BASE_URL: "https://insforge.test",
  API_KEY: "admin-key",
  WOMPI_PUBLIC_KEY: "pub_test_abc",
  WOMPI_INTEGRITY_SECRET: "test_integrity_secret",
  APP_URL: "https://reservas.test"
};
let env: Record<string, string>;

beforeEach(() => {
  env = { ...BASE_ENV };
  resetFakeDb(
    {
      organizations: [{ id: ORG, name: "Negocio A", status: "active" }],
      organization_members: [
        { organization_id: ORG, user_id: "user-owner", role: "owner" },
        { organization_id: ORG, user_id: "user-staff", role: "staff" },
        { organization_id: ORG, user_id: "user-support", role: "owner" }
      ],
      support_staff: [{ user_id: "user-support", role: "admin", active: true }],
      subscription_payments: []
    },
    { "token-owner": "user-owner", "token-staff": "user-staff", "token-support": "user-support" }
  );
  vi.stubGlobal("Deno", { env: { get: (key: string) => env[key] } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function checkout(body: Record<string, unknown>, token = "token-owner"): Promise<Response> {
  const mod = (await import("../../../functions/wompi-checkout.ts")) as { default: (req: Request) => Promise<Response> };
  return mod.default(
    new Request("https://insforge.test/functions/wompi-checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ organization_id: ORG, ...body })
    })
  );
}

describe("wompi-checkout", () => {
  it("arma el checkout con el monto vigente con IVA, firmado, y deja el pago pendiente", async () => {
    const res = await checkout({ option_id: "annual", amount: 1 });
    expect(res.status).toBe(200);
    const { checkout_url, reference, amount } = (await res.json()) as { checkout_url: string; reference: string; amount: number };

    expect(amount).toBe(1_785_000); // $1.500.000 + 19 % de IVA; el "amount" del navegador se ignora
    const url = new URL(checkout_url);
    expect(url.origin + url.pathname).toBe("https://checkout.wompi.co/p/");
    expect(url.searchParams.get("public-key")).toBe("pub_test_abc");
    expect(url.searchParams.get("amount-in-cents")).toBe("178500000");
    expect(url.searchParams.get("currency")).toBe("COP");
    expect(url.searchParams.get("reference")).toBe(reference);
    expect(url.searchParams.get("redirect-url")).toBe("https://reservas.test/dashboard/settings?pago=wompi#suscripcion");
    const expected = crypto.createHash("sha256").update(`${reference}178500000COPtest_integrity_secret`).digest("hex");
    expect(url.searchParams.get("signature:integrity")).toBe(expected);
    expect(checkout_url).not.toContain("test_integrity_secret");

    const insert = fakeDb.writes.find((w) => w.table === "subscription_payments" && w.op === "insert");
    expect(insert?.payload).toMatchObject([
      { organization_id: ORG, provider: "wompi", reference, months: 12, amount: 1_785_000, amount_in_cents: 178_500_000, note: "Plan anual (12 meses)" }
    ]);
  });

  it("el plan Gestión cobra su propio precio", async () => {
    const res = await checkout({ option_id: "management_monthly" });
    const { amount } = (await res.json()) as { amount: number };
    expect(amount).toBe(82_110);
  });

  it("el pago de prueba cobra $5.000 y solo lo puede usar un administrador de soporte", async () => {
    expect((await checkout({ option_id: "wompi_test" })).status).toBe(403);
    expect(fakeDb.writes.filter((w) => w.table === "subscription_payments")).toHaveLength(0);

    const res = await checkout({ option_id: "wompi_test" }, "token-support");
    expect(res.status).toBe(200);
    const { checkout_url, amount } = (await res.json()) as { checkout_url: string; amount: number };
    expect(amount).toBe(5_000);
    expect(new URL(checkout_url).searchParams.get("amount-in-cents")).toBe("500000");
    const insert = fakeDb.writes.find((w) => w.table === "subscription_payments" && w.op === "insert");
    expect(insert?.payload).toMatchObject([{ months: 1, amount: 5_000, amount_in_cents: 500_000 }]);
  });

  it("rechaza una opción que no existe", async () => {
    expect((await checkout({ option_id: "gratis" })).status).toBe(400);
  });

  it("el staff no puede pagar la suscripción", async () => {
    expect((await checkout({ option_id: "monthly" }, "token-staff")).status).toBe(403);
  });

  it("sin las claves de Wompi avisa que el pago en línea no está disponible, sin crear nada", async () => {
    env.WOMPI_INTEGRITY_SECRET = "";
    const res = await checkout({ option_id: "monthly" });
    expect(res.status).toBe(503);
    expect(fakeDb.writes.filter((w) => w.table === "subscription_payments")).toHaveLength(0);
  });
});
