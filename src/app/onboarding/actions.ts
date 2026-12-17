"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/org";

export async function createWorkspace(fd: FormData) {
  const parsed = z.object({
    account_name: z.string().trim().min(2).max(120),
    kind: z.enum(["company", "consultancy"]),
    org_name: z.string().trim().min(2).max(120),
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "El identificador usa letras minúsculas, números y guiones"),
  }).safeParse(Object.fromEntries(fd));
  if (!parsed.success) redirect("/onboarding?error=" + encodeURIComponent(parsed.error.issues[0]?.message ?? "Datos inválidos"));

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_account_with_org", {
    p_account_name: parsed.data.account_name, p_kind: parsed.data.kind,
    p_org_name: parsed.data.org_name, p_org_slug: parsed.data.slug,
  });
  if (error) {
    const msg = /duplicate key.*slug/.test(error.message) ? "Ese identificador ya está en uso" : dbError(error);
    redirect("/onboarding?error=" + encodeURIComponent(msg));
  }
  redirect(`/o/${parsed.data.slug}`);
}
