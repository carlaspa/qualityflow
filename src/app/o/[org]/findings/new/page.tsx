import { notFound } from "next/navigation";
import { Alert, Button, Card } from "@/components/ui";
import { getMembers, getT } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { FINDING_KINDS, FINDING_SOURCES } from "@/lib/domain/findings";
import { createFinding } from "../actions";

export const metadata = { title: "Registrar hallazgo" };

export default async function NewFindingPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<{ error?: string }> }) {
  const { org: slug } = await params;
  const { error } = await searchParams;
  const { ctx, t } = await getT(slug);
  if (!ctx.perms.has("finding.create")) notFound();
  const supabase = await createClient();
  const [{ data: processes }, { data: reqs }, members] = await Promise.all([
    supabase.from("processes").select("id, code, name").eq("organization_id", ctx.org.id).eq("active", true).order("name"),
    supabase.from("requirement_refs").select("id, clause, title").eq("organization_id", ctx.org.id),
    getMembers(ctx.org.id),
  ]);
  const sortedReqs = (reqs ?? []).sort((a, b) => a.clause.localeCompare(b.clause, "es", { numeric: true }));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <a href={`/o/${slug}/findings`} className="text-sm text-slate-500 underline">← {t.common.back}</a>
      <h1 className="text-2xl font-semibold text-brand-900">Registrar hallazgo</h1>
      <p className="text-sm text-slate-500">El código se asigna automáticamente al guardar.</p>
      {error && <Alert>{error}</Alert>}
      <Card>
        <form action={createFinding.bind(null, slug)} className="grid gap-4 sm:grid-cols-2">
          <label>Tipo
            <select name="kind" defaultValue="nonconformity" required>
              {FINDING_KINDS.map((k) => <option key={k} value={k}>{t.findingKind[k]}</option>)}
            </select>
          </label>
          <label>Clasificación (solo no conformidades)
            <select name="severity" defaultValue="minor">
              <option value="">—</option>
              <option value="major">{t.severity.major}</option>
              <option value="minor">{t.severity.minor}</option>
            </select>
          </label>
          <label className="sm:col-span-2">{t.common.title}<input name="title" required maxLength={200} /></label>
          <label className="sm:col-span-2">{t.common.description}<textarea name="description" rows={4} required maxLength={5000} placeholder="Qué se encontró, dónde y cuándo." /></label>
          <label className="sm:col-span-2">Evidencia objetiva<textarea name="objective_evidence" rows={3} maxLength={5000} placeholder="Registros, observaciones o declaraciones verificadas que sustentan el hallazgo." /></label>
          <label>Fuente
            <select name="source" defaultValue="internal_audit" required>
              {FINDING_SOURCES.map((s) => <option key={s} value={s}>{t.findingSource[s]}</option>)}
            </select>
          </label>
          <label>Fecha de detección<input type="date" name="detected_on" defaultValue={today} max={today} required /></label>
          <label>{t.common.process}
            <select name="process_id" defaultValue=""><option value="">—</option>
              {(processes ?? []).map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
            </select>
          </label>
          <label>Requisito relacionado
            <select name="requirement_id" defaultValue=""><option value="">—</option>
              {sortedReqs.map((r) => <option key={r.id} value={r.id}>{r.clause} · {r.title}</option>)}
            </select>
          </label>
          <label>{t.common.responsible}
            <select name="responsible_id" defaultValue=""><option value="">{t.common.none}</option>
              {members.filter((m) => m.role !== "viewer").map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}
            </select>
          </label>
          <label>{t.common.dueDate}<input type="date" name="due_date" min={today} /></label>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <a href={`/o/${slug}/findings`} className="rounded-md border border-slate-300 px-3 py-2 text-sm">{t.common.cancel}</a>
            <Button>Registrar</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
