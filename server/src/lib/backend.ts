import { createClient } from "@supabase/supabase-js";
import { env } from "../config/env.js";

/**
 * Cliente de Supabase con la clave service_role: salta RLS y los privilegios
 * por columna, y public.is_backend_caller() lo reconoce como el server. Solo
 * vive en este compute service (Railway / Dokploy); nunca se expone al panel.
 * El panel no llama a este servicio con el token del usuario: lo que dispara
 * va por las Edge Functions (ver /functions). Este servicio atiende los
 * webhooks de Telegram/YCloud/Wompi, la redirección de Google OAuth, la
 * página pública y las tareas programadas.
 */
export const supabaseAdmin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

/**
 * Acceso a la base y al almacenamiento con la forma que usa el resto del
 * server (`backend.database.from(...)`, `backend.storage.from(...)`).
 * `database` es el mismo cliente de supabase-js: from/rpc funcionan igual.
 */
export const backend = {
  database: supabaseAdmin,
  storage: supabaseAdmin.storage
};

export type BackendDatabase = typeof supabaseAdmin;
