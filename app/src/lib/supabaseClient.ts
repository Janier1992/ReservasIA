import { createClient } from "@supabase/supabase-js";
import { env } from "./env";

/**
 * Cliente único de Supabase del panel: datos (PostgREST, con RLS según el
 * usuario), Auth, Storage, Realtime y Edge Functions. La sesión se guarda en
 * localStorage y se recupera sola al abrir la app; también toma la sesión que
 * traen en la dirección los enlaces de Google y de recuperación de contraseña.
 */
export const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
