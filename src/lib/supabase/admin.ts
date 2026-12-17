import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

/**
 * Cliente con la clave de servicio: ignora RLS. Usarlo SOLO en el worker
 * de trabajos y en tareas de plataforma, nunca para atender pedidos de
 * usuarios con datos que ellos eligen.
 */
export function createAdminClient() {
  return createClient(env.supabaseUrl(), env.serviceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
