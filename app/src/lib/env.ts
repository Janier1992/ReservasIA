function requireEnv(name: string): string {
  const value = import.meta.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Revisá tu archivo .env (ver .env.example).`);
  }
  return value;
}

export const env = {
  SUPABASE_URL: requireEnv("VITE_SUPABASE_URL"),
  SUPABASE_ANON_KEY: requireEnv("VITE_SUPABASE_ANON_KEY"),
  // Opcional a propósito: sin esta clave las notificaciones push simplemente
  // quedan deshabilitadas (ver lib/pushNotifications.ts), el resto de la app
  // funciona igual.
  VAPID_PUBLIC_KEY: import.meta.env.VITE_VAPID_PUBLIC_KEY ?? "",
  // URL del compute service (Railway), sin barra final. Opcional: sin ella
  // la página pública de reservas (/r/:slug) muestra que no está disponible.
  API_URL: (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, ""),
  // Número de Nequi donde los negocios pagan la suscripción de ReservasIA
  // (no es secreto: se muestra en el panel). Opcional: sin él, la tarjeta de
  // Suscripción pide escribirle a soporte para recibirlo.
  SUBSCRIPTION_NEQUI_NUMBER: (import.meta.env.VITE_SUBSCRIPTION_NEQUI_NUMBER ?? "").trim(),
  // "true" cuando Wompi ya está configurado (claves en las funciones de Supabase y secreto de
  // eventos en Railway): la tarjeta de Suscripción ofrece el pago en línea.
  // Sin él, solo el pago manual por Nequi, como siempre.
  WOMPI_ENABLED: (import.meta.env.VITE_WOMPI_ENABLED ?? "").trim() === "true"
};
