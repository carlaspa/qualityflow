"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { dbError, getOrgContext } from "@/lib/org";
import {
  actionSchema, effectivenessSchema, implementSchema, ISHIKAWA_CATEGORIES,
  newFindingSchema, rcaSchema, transitionSchema,
} from "@/lib/domain/findings";
import { sha256Hex, validateUpload } from "@/lib/files";

/**
 * Acciones del módulo de hallazgos. Cada una valida la entrada y delega
 * las reglas de negocio en la base (RLS + disparadores). Los errores de
 * la base vuelven a la pantalla como mensaje.
 */
const back = (slug: string, id: string, msg?: string, ok?: string) =>
  redirect(`/o/${slug}/findings/${id}${msg ? `?error=${encodeURIComponent(msg)}` : ok ? `?ok=${encodeURIComponent(ok)}` : ""}`);

export async function createFinding(slug: string, fd: FormData) {
  const ctx = await getOrgContext(slug);
  const parsed = newFindingSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) {
    redirect(`/o/${slug}/findings/new?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Datos inválidos")}`);
  }
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.from("findings").insert({
    organization_id: ctx.org.id,
    kind: v.kind,
    severity: v.kind === "nonconformity" ? v.severity : null,
    title: v.title, description: v.description,
    objective_evidence: v.objective_evidence || null,
    source: v.source, process_id: v.process_id, requirement_id: v.requirement_id,
    responsible_id: v.responsible_id, detected_on: v.detected_on, due_date: v.due_date,
  }).select("id").single();
  if (error) redirect(`/o/${slug}/findings/new?error=${encodeURIComponent(dbError(error))}`);
  revalidatePath(`/o/${slug}`);
  redirect(`/o/${slug}/findings/${data.id}?ok=${encodeURIComponent("Hallazgo registrado")}`);
}

export async function transitionFinding(slug: string, id: string, fd: FormData) {
  await getOrgContext(slug);
  const parsed = transitionSchema.safeParse({ to: fd.get("to"), reason: fd.get("reason") ?? "" });
  if (!parsed.success) back(slug, id, "Estado inválido");
  const supabase = await createClient();
  const { error } = await supabase.rpc("transition_finding", {
    p_finding: id, p_to: parsed.data!.to, p_reason: parsed.data!.reason || null,
  });
  if (error) back(slug, id, dbError(error));
  revalidatePath(`/o/${slug}`);
  back(slug, id, undefined, "Estado actualizado");
}

export async function addAction(slug: string, id: string, fd: FormData) {
  const ctx = await getOrgContext(slug);
  const parsed = actionSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) back(slug, id, parsed.error!.issues[0]?.message);
  const supabase = await createClient();
  const { error } = await supabase.from("finding_actions").insert({
    organization_id: ctx.org.id, finding_id: id, ...parsed.data!,
  });
  if (error) back(slug, id, dbError(error));
  back(slug, id, undefined, "Acción agregada");
}

export async function implementAction(slug: string, id: string, actionId: string, fd: FormData) {
  await getOrgContext(slug);
  const parsed = implementSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) back(slug, id, "Indicá la fecha y qué se hizo");
  const supabase = await createClient();
  const { error, count } = await supabase.from("finding_actions")
    .update({ status: "implemented", ...parsed.data! }, { count: "exact" }).eq("id", actionId);
  if (error) back(slug, id, dbError(error));
  if (count === 0) back(slug, id, "No tenés permiso para actualizar esa acción");
  back(slug, id, undefined, "Acción marcada como implementada");
}

export async function saveRootCause(slug: string, id: string, fd: FormData) {
  const ctx = await getOrgContext(slug);
  const categories: Record<string, string> = {};
  for (const c of ISHIKAWA_CATEGORIES) categories[c] = String(fd.get(`cat_${c}`) ?? "");
  const parsed = rcaSchema.safeParse({
    method: fd.get("method"),
    root_cause: fd.get("root_cause") ?? "",
    whys: fd.getAll("why").map(String).filter((w) => w.trim().length > 0),
    categories,
  });
  if (!parsed.success) back(slug, id, "Revisá el análisis de causa");
  const v = parsed.data!;
  const data = v.method === "five_whys" ? { whys: v.whys } : v.method === "ishikawa" ? { categories: v.categories } : {};
  const supabase = await createClient();
  const { error } = await supabase.from("root_cause_analyses").upsert(
    { organization_id: ctx.org.id, finding_id: id, method: v.method, data, root_cause: v.root_cause || null },
    { onConflict: "finding_id" },
  );
  if (error) back(slug, id, dbError(error));
  back(slug, id, undefined, "Análisis de causa guardado");
}

export async function addVerification(slug: string, id: string, fd: FormData) {
  const ctx = await getOrgContext(slug);
  const parsed = effectivenessSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) back(slug, id, "Completá método, resultado y evidencia");
  const supabase = await createClient();
  const { error } = await supabase.from("effectiveness_checks").insert({
    organization_id: ctx.org.id, finding_id: id, ...parsed.data!,
  });
  if (error) back(slug, id, dbError(error));
  revalidatePath(`/o/${slug}`);
  back(slug, id, undefined, parsed.data!.result === "effective"
    ? "Verificación registrada. Ya se puede cerrar el hallazgo."
    : "Verificación no eficaz: el hallazgo se reabrió.");
}

export async function uploadEvidence(slug: string, id: string, fd: FormData) {
  const ctx = await getOrgContext(slug);
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) back(slug, id, "Elegí un archivo");
  const f = file as File;
  const bytes = new Uint8Array(await f.arrayBuffer());
  const check = validateUpload(f.name, bytes);
  if (!check.ok) back(slug, id, check.error);
  if (!check.ok) return;
  const attachmentId = crypto.randomUUID();
  const path = `${ctx.org.id}/finding/${id}/${attachmentId}-${check.safeName}`;
  const supabase = await createClient();
  const up = await supabase.storage.from("evidence").upload(path, bytes, { contentType: check.mime, upsert: false });
  if (up.error) back(slug, id, "No se pudo subir el archivo: " + up.error.message);
  const { error } = await supabase.from("attachments").insert({
    id: attachmentId, organization_id: ctx.org.id, entity_type: "finding", entity_id: id,
    storage_path: path, file_name: f.name.slice(0, 200), mime_type: check.mime,
    size_bytes: bytes.length, sha256: await sha256Hex(bytes),
  });
  if (error) back(slug, id, dbError(error));
  back(slug, id, undefined, "Evidencia adjuntada");
}
