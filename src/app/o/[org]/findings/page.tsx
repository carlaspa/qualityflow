import { Badge, Card, statusTone } from "@/components/ui";
import { getMembers, getT } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { FINDING_KINDS, FINDING_STATUSES, isOverdue } from "@/lib/domain/findings";

export const metadata = { title: "Hallazgos" };

type SP = { status?: string; kind?: string; process?: string; responsible?: string; overdue?: string; open?: string; q?: string };

export default async function FindingsPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const { ctx, t } = await getT(slug);
  const supabase = await createClient();

  let query = supabase.from("findings")
    .select("id, code, kind, severity, status, title, due_date, detected_on, responsible_id, process_id")
    .eq("organization_id", ctx.org.id).order("detected_on", { ascending: false }).limit(200);
  if (sp.status && (FINDING_STATUSES as readonly string[]).includes(sp.status)) query = query.eq("status", sp.status);
  if (sp.kind && (FINDING_KINDS as readonly string[]).includes(sp.kind)) query = query.eq("kind", sp.kind);
  if (sp.process) query = query.eq("process_id", sp.process);
  if (sp.responsible) query = query.eq("responsible_id", sp.responsible);
  if (sp.open) query = query.neq("status", "closed");
  if (sp.overdue) query = query.neq("status", "closed").lt("due_date", new Date().toISOString().slice(0, 10));
  if (sp.q) query = query.or(`title.ilike.%${sp.q.replace(/[%,()]/g, "")}%,code.ilike.%${sp.q.replace(/[%,()]/g, "")}%`);

  const [{ data: rows, error }, { data: processes }, members] = await Promise.all([
    query,
    supabase.from("processes").select("id, name").eq("organization_id", ctx.org.id).order("name"),
    getMembers(ctx.org.id),
  ]);
  if (error) throw new Error(error.message);
  const procName = new Map((processes ?? []).map((p) => [p.id, p.name]));
  const memberName = new Map(members.map((m) => [m.user_id, m.name]));
  const canCreate = ctx.perms.has("finding.create");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-brand-900">{t.nav.findings}</h1>
        {canCreate && <a href={`/o/${slug}/findings/new`} className="rounded-md bg-brand-700 px-3 py-2 text-sm font-medium text-white hover:bg-brand-800">+ Registrar hallazgo</a>}
      </div>

      <Card>
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="lg:col-span-2">Buscar<input name="q" defaultValue={sp.q} placeholder="Código o título" /></label>
          <label>{t.common.status}<select name="status" defaultValue={sp.status ?? ""}><option value="">{t.common.all}</option>{FINDING_STATUSES.map((s) => <option key={s} value={s}>{t.findingStatus[s]}</option>)}</select></label>
          <label>Tipo<select name="kind" defaultValue={sp.kind ?? ""}><option value="">{t.common.all}</option>{FINDING_KINDS.map((k) => <option key={k} value={k}>{t.findingKind[k]}</option>)}</select></label>
          <label>{t.common.process}<select name="process" defaultValue={sp.process ?? ""}><option value="">{t.common.all}</option>{(processes ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label>{t.common.responsible}<select name="responsible" defaultValue={sp.responsible ?? ""}><option value="">{t.common.all}</option>{members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}</select></label>
          <div className="flex items-end gap-3 sm:col-span-2 lg:col-span-6">
            <label className="flex items-center gap-2 font-normal"><input type="checkbox" name="overdue" value="1" defaultChecked={!!sp.overdue} className="mt-0 w-auto" />Solo vencidos</label>
            <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">{t.common.filter}</button>
            <a href={`/o/${slug}/findings`} className="text-sm text-slate-500 underline">Limpiar</a>
          </div>
        </form>
      </Card>

      {(rows ?? []).length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-500">{t.common.empty}</p>
      ) : (
        <>
          <ul className="space-y-2 md:hidden">
            {rows!.map((f) => (
              <li key={f.id}>
                <a href={`/o/${slug}/findings/${f.id}`} className="block rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-slate-500">{f.code}</span>
                    <Badge tone={statusTone(f.status)}>{t.findingStatus[f.status as keyof typeof t.findingStatus]}</Badge>
                  </div>
                  <p className="mt-1 font-medium">{f.title}</p>
                  {f.due_date && <p className={`mt-1 text-xs ${isOverdue(f.due_date, f.status) ? "text-bad" : "text-slate-500"}`}>{t.common.dueDate}: {f.due_date}</p>}
                </a>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-3 py-2">Código</th><th className="px-3 py-2">{t.common.title}</th><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">{t.common.process}</th><th className="px-3 py-2">{t.common.responsible}</th><th className="px-3 py-2">{t.common.dueDate}</th><th className="px-3 py-2">{t.common.status}</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows!.map((f) => (
                  <tr key={f.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono text-xs"><a className="text-brand-700 hover:underline" href={`/o/${slug}/findings/${f.id}`}>{f.code}</a></td>
                    <td className="max-w-xs truncate px-3 py-2"><a href={`/o/${slug}/findings/${f.id}`} className="hover:underline">{f.title}</a></td>
                    <td className="px-3 py-2">{t.findingKind[f.kind as keyof typeof t.findingKind]}{f.severity ? ` · ${t.severity[f.severity as keyof typeof t.severity]}` : ""}</td>
                    <td className="px-3 py-2">{f.process_id ? procName.get(f.process_id) : "—"}</td>
                    <td className="px-3 py-2">{f.responsible_id ? memberName.get(f.responsible_id) : t.common.none}</td>
                    <td className={`px-3 py-2 ${isOverdue(f.due_date, f.status) ? "font-medium text-bad" : ""}`}>{f.due_date ?? "—"}</td>
                    <td className="px-3 py-2"><Badge tone={statusTone(f.status)}>{t.findingStatus[f.status as keyof typeof t.findingStatus]}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
