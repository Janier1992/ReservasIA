import type { SubscriptionPayment } from "@/types/domain";

/**
 * Cada clic en "Pagar en línea" deja un pago pendiente con su referencia de
 * Wompi. Si el negocio cierra el checkout sin pagar, Wompi nunca avisa y el
 * pago queda pendiente para siempre. Pasado este plazo se considera
 * abandonado: se oculta del historial del negocio y soporte lo ve como "Sin
 * completar". No se borra ni cambia de estado: si Wompi avisa tarde, el
 * webhook igual lo aplica.
 */
export const ONLINE_PAYMENT_ABANDON_HOURS = 24;

type PaymentLike = Pick<SubscriptionPayment, "provider" | "status" | "created_at">;

export function isAbandonedOnlinePayment(payment: PaymentLike, now: Date = new Date()): boolean {
  if (payment.provider !== "wompi" || payment.status !== "pending") return false;
  const createdAt = Date.parse(payment.created_at);
  return Number.isFinite(createdAt) && now.getTime() - createdAt > ONLINE_PAYMENT_ABANDON_HOURS * 60 * 60 * 1000;
}
