import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMessages } from "@/lib/i18n";

export type OrgContext = {
  org: { id: string; name: string; slug: string; account_id: string };
  user: { id: string; email: string | undefined };
  role: string;
  perms: Set<string>;
  locale: string;
};

/**
 * Resuelve la organización de la URL. Si el usuario no es miembro, RLS
 * no devuelve la fila y se responde 404 (no se revela que existe).
 */
export const getOrgContext = cache(async (slug: string): Promise<OrgContext> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");

  const { data: org } = await supabase
    .from("organizations").select("id, name, slug, account_id").eq("slug", slug).maybeSingle();
  if (!org) notFound();

  const [{ data: membership }, { data: profile }] = await Promise.all([
    supabase.from("memberships").select("role").eq("organization_id", org.id).eq("user_id", auth.user.id).single(),
    supabase.from("profiles").select("locale").eq("id", auth.user.id).maybeSingle(),
  ]);
  const role = membership?.role ?? "viewer";
  const { data: perms } = await supabase.from("role_permissions").select("permission").eq("role", role);

  return {
    org,
    user: { id: auth.user.id, email: auth.user.email },
    role,
    perms: new Set((perms ?? []).map((p) => p.permission as string)),
    locale: profile?.locale ?? "es",
  };
});

export async function getT(slug: string) {
  const ctx = await getOrgContext(slug);
  return { ctx, t: getMessages(ctx.locale) };
}

export type Member = { user_id: string; role: string; name: string };

export const getMembers = cache(async (orgId: string): Promise<Member[]> => {
  const supabase = await createClient();
  const { data: ms } = await supabase
    .from("memberships").select("user_id, role").eq("organization_id", orgId).eq("active", true);
  const ids = (ms ?? []).map((m) => m.user_id);
  if (ids.length === 0) return [];
  const { data: profiles } = await supabase.from("profiles").select("id, full_name, email").in("id", ids);
  const byId = new Map((profiles ?? []).map((p) => [p.id, p.full_name || p.email || p.id]));
  return (ms ?? [])
    .map((m) => ({ user_id: m.user_id, role: m.role, name: byId.get(m.user_id) ?? m.user_id }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
});

/** Traduce errores de la base (en español) a un mensaje para la interfaz. */
export function dbError(e: { message?: string; code?: string } | null): string {
  if (!e) return "Error desconocido";
  if (e.code === "42501" || /row-level security/.test(e.message ?? "")) return "No tenés permiso para esta acción";
  return e.message ?? "Error desconocido";
}
