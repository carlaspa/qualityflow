/** Lectura de variables de entorno con error claro si falta alguna. */
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Falta la variable de entorno ${name}. Revisá .env.local (ver .env.example).`);
  return v;
}

export const env = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => required("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  serviceRoleKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),
  appUrl: () => process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  cronSecret: () => required("CRON_SECRET"),
  tokenKey: () => required("TOKEN_ENCRYPTION_KEY"),
  resendKey: () => process.env.RESEND_API_KEY || null,
  emailFrom: () => process.env.EMAIL_FROM ?? "QUALITYFLOW <onboarding@resend.dev>",
};
