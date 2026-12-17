"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";

const safeNext = (n: unknown) => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") ? n : "/orgs");

export async function signInWithPassword(fd: FormData) {
  const parsed = z.object({ email: z.email(), password: z.string().min(8) }).safeParse({
    email: fd.get("email"), password: fd.get("password"),
  });
  if (!parsed.success) redirect("/login?error=" + encodeURIComponent("Correo o contraseña inválidos"));
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) redirect("/login?error=" + encodeURIComponent("No pudimos ingresar con esos datos"));
  redirect(safeNext(fd.get("next")));
}

export async function sendMagicLink(fd: FormData) {
  const email = z.email().safeParse(fd.get("email"));
  if (!email.success) redirect("/login?error=" + encodeURIComponent("Correo inválido"));
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: email.data,
    options: { emailRedirectTo: `${env.appUrl()}/auth/callback?next=${encodeURIComponent(safeNext(fd.get("next")))}`, shouldCreateUser: false },
  });
  // Mismo mensaje exista o no la cuenta: no revela qué correos están registrados.
  if (error && !/not found|signups not allowed/i.test(error.message)) {
    redirect("/login?error=" + encodeURIComponent("No pudimos enviar el enlace. Probá de nuevo en unos minutos."));
  }
  redirect("/login?sent=1");
}

export async function signUp(fd: FormData) {
  const parsed = z.object({
    full_name: z.string().trim().min(2).max(120),
    email: z.email(),
    password: z.string().min(10, "La contraseña debe tener al menos 10 caracteres"),
  }).safeParse({ full_name: fd.get("full_name"), email: fd.get("email"), password: fd.get("password") });
  if (!parsed.success) redirect("/signup?error=" + encodeURIComponent(parsed.error.issues[0]?.message ?? "Datos inválidos"));
  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { full_name: parsed.data.full_name }, emailRedirectTo: `${env.appUrl()}/auth/callback?next=/onboarding` },
  });
  if (error) redirect("/signup?error=" + encodeURIComponent(error.message));
  redirect("/signup?sent=1");
}
