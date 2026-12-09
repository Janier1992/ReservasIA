import { describe, expect, it, vi } from "vitest";
import { createBackendMock } from "./helpers/backendMock.js";

let backendMockInstance = createBackendMock({});

vi.mock("../src/lib/backend.js", () => ({
  get backend() {
    return backendMockInstance;
  }
}));

const { suspendExpiredSubscriptions } = await import("../src/services/subscription/subscriptionService.js");

describe("suspendExpiredSubscriptions", () => {
  it("suspende los negocios con la suscripción ya vencida", async () => {
    backendMockInstance = createBackendMock({
      organizations: { data: [{ id: "org-1" }, { id: "org-2" }], error: null }
    });

    const result = await suspendExpiredSubscriptions();
    expect(result).toEqual({ suspended: 2 });
  });

  it("informa cero cuando no hay nada vencido (ninguna fila cumple los filtros)", async () => {
    backendMockInstance = createBackendMock({
      organizations: { data: [], error: null }
    });

    const result = await suspendExpiredSubscriptions();
    expect(result).toEqual({ suspended: 0 });
  });

  it("nunca lanza excepción si falla la actualización, solo informa cero", async () => {
    backendMockInstance = createBackendMock({
      organizations: { data: null, error: { message: "db down" } }
    });

    await expect(suspendExpiredSubscriptions()).resolves.toEqual({ suspended: 0 });
  });
});
