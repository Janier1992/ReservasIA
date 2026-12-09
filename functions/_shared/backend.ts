/**
 * Acceso a Supabase desde las Edge Functions, con la forma que usan las
 * funciones (`client.auth.getCurrentUser()`, `client.database.from(...)`,
 * `client.storage.from(...)`).
 *
 * Supabase inyecta SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY
 * en cada función; no hay que cargarlos como secretos.
 */
import { createClient } from "npm:@supabase/supabase-js@2.119.2";

const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Falta ${name} en el entorno de la función`);
  return value;
}

/**
 * Cliente con los permisos del usuario que llama: las consultas pasan por
 * RLS con su token, y getCurrentUser() valida el token contra Supabase Auth.
 */
export function createUserClient(accessToken: string) {
  const client = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    auth: NO_SESSION,
    global: { headers: { Authorization: `Bearer ${accessToken}` } }
  });
  return {
    auth: {
      getCurrentUser: async () => {
        const { data, error } = await client.auth.getUser(accessToken);
        return { data: { user: error ? null : data.user }, error };
      }
    },
    database: client,
    storage: client.storage
  };
}

/** Cliente service_role: salta RLS; is_backend_caller() lo trata como el server. */
export function createAdminClient() {
  const client = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: NO_SESSION });
  return { database: client, storage: client.storage };
}
