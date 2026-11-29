import rateLimit from "express-rate-limit";
import { ErrorCodes } from "../utils/AppError.js";

function jsonRateLimitHandler(_req: unknown, res: import("express").Response) {
  res.status(429).json({
    error: { code: ErrorCodes.RATE_LIMITED, message: "Demasiadas solicitudes. Intentá de nuevo en unos minutos." }
  });
}

/** API pública general del dashboard. */
export const publicApiRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: jsonRateLimitHandler
});

/**
 * Webhook de Wompi: una sola URL para toda la plataforma. Wompi manda pocos
 * avisos por pago (más reintentos); el tope corta a quien intente probar
 * firmas a ciegas sin frenar los avisos reales.
 */
export const wompiWebhookRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: jsonRateLimitHandler
});
