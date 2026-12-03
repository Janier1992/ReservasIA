/**
 * Plazo de gracia al reactivar un negocio suspendido por falta de pago
 * (soporte, SupportBusinessDetailPage). El plazo termina al final del día
 * elegido en Colombia (11:59 p. m.). Si para entonces no pagó, la tarea
 * horaria del server lo vuelve a suspender y le avisa por correo.
 */
export const GRACE_TIMEZONE = "America/Bogota";
/** Colombia no tiene horario de verano. */
const BOGOTA_OFFSET = "-05:00";
export const GRACE_PRESET_DAYS = [1, 2, 3] as const;
/** Tope para una fecha elegida a mano. */
export const MAX_GRACE_DAYS = 30;

const DAY_MS = 86_400_000;

/** Fecha (AAAA-MM-DD) en Colombia, `days` días después de `now`. */
export function bogotaDatePlusDays(days: number, now = new Date()): string {
  return new Date(now.getTime() + days * DAY_MS).toLocaleDateString("en-CA", { timeZone: GRACE_TIMEZONE });
}

/** Fin del día elegido en Colombia: hasta ahí queda activo. */
export function graceEndsAt(date: string): Date {
  return new Date(`${date}T23:59:59${BOGOTA_OFFSET}`);
}

/** null si la fecha sirve; si no, el motivo para mostrar. */
export function graceDateError(date: string, now = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(graceEndsAt(date).getTime())) return "Elegí una fecha.";
  if (date < bogotaDatePlusDays(0, now)) return "La fecha ya pasó.";
  if (date > bogotaDatePlusDays(MAX_GRACE_DAYS, now)) return `El plazo puede ser de hasta ${MAX_GRACE_DAYS} días.`;
  return null;
}

/**
 * Vencimiento nuevo al reactivar: el fin del plazo, salvo que el negocio ya
 * tenga pagado un vencimiento posterior (por ejemplo, si soporte lo había
 * suspendido a mano): ese no se acorta.
 */
export function reactivationExpiresAt(graceDate: string, currentExpiresAt: string | null): Date {
  const grace = graceEndsAt(graceDate);
  const current = currentExpiresAt ? new Date(currentExpiresAt) : null;
  return current && current > grace ? current : grace;
}

export function formatGraceDate(date: Date): string {
  return date.toLocaleDateString("es-CO", { timeZone: GRACE_TIMEZONE, weekday: "long", day: "numeric", month: "long" });
}
