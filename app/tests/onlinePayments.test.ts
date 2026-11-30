import { describe, expect, it } from "vitest";
import { isAbandonedOnlinePayment } from "../src/lib/onlinePayments";

const now = new Date("2026-12-01T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

describe("pagos en línea abandonados", () => {
  it("un pago de Wompi pendiente por más de 24 h se considera abandonado", () => {
    expect(isAbandonedOnlinePayment({ provider: "wompi", status: "pending", created_at: hoursAgo(25) }, now)).toBe(true);
  });

  it("uno reciente sigue procesándose", () => {
    expect(isAbandonedOnlinePayment({ provider: "wompi", status: "pending", created_at: hoursAgo(2) }, now)).toBe(false);
  });

  it("los pagos resueltos y los manuales nunca se ocultan", () => {
    expect(isAbandonedOnlinePayment({ provider: "wompi", status: "confirmed", created_at: hoursAgo(100) }, now)).toBe(false);
    expect(isAbandonedOnlinePayment({ provider: "wompi", status: "rejected", created_at: hoursAgo(100) }, now)).toBe(false);
    expect(isAbandonedOnlinePayment({ provider: "manual", status: "pending", created_at: hoursAgo(100) }, now)).toBe(false);
  });
});
