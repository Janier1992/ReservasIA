import { describe, expect, it } from "vitest";
import { bogotaDatePlusDays, graceDateError, graceEndsAt, reactivationExpiresAt } from "../src/lib/gracePeriod";

// 3 de diciembre, 9:00 p. m. en Colombia (ya es 4 de diciembre en UTC).
const NOW = new Date("2026-12-04T02:00:00.000Z");

describe("plazo de gracia al reactivar", () => {
  it("cuenta los días en hora de Colombia, no en UTC", () => {
    expect(bogotaDatePlusDays(0, NOW)).toBe("2026-12-03");
    expect(bogotaDatePlusDays(1, NOW)).toBe("2026-12-04");
    expect(bogotaDatePlusDays(3, NOW)).toBe("2026-12-06");
  });

  it("el plazo termina a las 11:59 p. m. del día elegido en Colombia", () => {
    expect(graceEndsAt("2026-12-05").toISOString()).toBe("2026-12-06T04:59:59.000Z");
  });

  it("no acepta fechas pasadas ni plazos de más de 30 días", () => {
    expect(graceDateError("2026-12-03", NOW)).toBeNull();
    expect(graceDateError("2027-01-02", NOW)).toBeNull();
    expect(graceDateError("2026-12-02", NOW)).toBe("La fecha ya pasó.");
    expect(graceDateError("2027-01-03", NOW)).toBe("El plazo puede ser de hasta 30 días.");
    expect(graceDateError("", NOW)).toBe("Elegí una fecha.");
  });

  it("no acorta un vencimiento ya pagado más largo que el plazo", () => {
    expect(reactivationExpiresAt("2026-12-05", "2026-11-30T05:00:00Z").toISOString()).toBe("2026-12-06T04:59:59.000Z");
    expect(reactivationExpiresAt("2026-12-05", null).toISOString()).toBe("2026-12-06T04:59:59.000Z");
    expect(reactivationExpiresAt("2026-12-05", "2027-01-15T05:00:00Z").toISOString()).toBe("2027-01-15T05:00:00.000Z");
  });
});
