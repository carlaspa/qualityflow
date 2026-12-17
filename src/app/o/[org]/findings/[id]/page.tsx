import { notFound } from "next/navigation";
import { Alert, Badge, Button, Card, statusTone } from "@/components/ui";
import { getMembers, getT } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import {
  ACTION_KINDS, ISHIKAWA_CATEGORIES, isOverdue, needsReason, nextStatuses,
  type FindingKind, type FindingStatus,
} from "@/lib/domain/findings";
import {
  addAction, addVerification, implementAction, saveRootCause, transitionFinding, uploadEvidence,
} from "../actions";

export default async function FindingDetail({ params, searchParams }: {
  params: Promise<{ org: string; id: string }>; searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const { org: slug, id } = await params;
  const sp = await searchParams;
  const { ctx, t } = await getT(slug);
  const supabase = await createClient();

  const { data: f } = await supabase.from("findings").select("*").eq("id", id).eq("organization_id", ctx.org.id).maybeSingle();
  if (!f) notFound();

  const [{ data: actions }, { data: rca }, { data: checks }, { data: history }, { data: files }, members, procRes, reqRes] = await Promise.all([
    supabase.from("finding_actions").select("*").eq("finding_id", id).order("created_at"),
    supabase.from("root_cause_analyses").select("*").eq("finding_id", id).maybeSingle(),
    supabase.from("effectiveness_checks").select("*").eq("finding_id", id).order("verified_at", { ascending: false }),
    supabase.from("finding_transitions").select("*").eq("finding_id", id).order("id", { ascending: false }),
    supabase.from("attachments").select("id, file_name, size_bytes, created_at").eq("entity_type", "finding").eq("entity_id", id).order("created_at"),
    getMembers(ctx.org.id),
    f.process_id ? supabase.from("processes").select("code, name").eq("id", f.process_id).single() : Promise.resolve({ data: null }),
    f.requirement_id ? supabase.from("requirement_refs").select("clause, title").eq("id", f.requirement_id).single() : Promise.resolve({ data: null }),
  ]);

  const who = new Map(members.map((m) => [m.user_id, m.name]));
  const name = (uid: string | null) => (uid ? who.get(uid) ?? "—" : t.common.none);
  const kind = f.kind as FindingKind;
  const status = f.status as FindingStatus;
  const isNc = kind === "nonconformity";
  const canTransition = ctx.perms.has("finding.transition") || f.responsible_id === ctx.user.id || ctx.perms.has("finding.close");
  const options = canTransition ? nextStatuses(kind, status) : [];
  const editable = status !== "closed";
  const whys: string[] = rca?.method === "five_whys" ? (rca.data?.whys ?? []) : [];
  const cats: Record<string, string> = rca?.method === "ishikawa" ? (rca.data?.categories ?? {}) : {};
  const assignable = members.filter((m) => m.role !== "viewer");
  const act = (fn: (s: string, i: string, fd: FormData) => Promise<void>) => fn.bind(null, slug, id);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <a href={`/o/${slug}/findings`} className="text-sm text-slate-500 underline">← {t.nav.findings}</a>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-slate-500">{f.code}</span>
          <Badge tone={statusTone(status)}>{t.findingStatus[status]}</Badge>
          <Badge tone="info">{t.findingKind[kind]}{f.severity ? ` · ${t.severity[f.severity as "major" | "minor"]}` : ""}</Badge>
          {isOverdue(f.due_date, status) && <Badge tone="bad">{t.common.overdue}</Badge>}
        </div>
        <h1 className="text-2xl font-semibold text-brand-900">{f.title}</h1>
      </header>

      {sp.error && <Alert>{sp.error}</Alert>}
      {sp.ok && <Alert tone="ok">{sp.ok}</Alert>}

      {options.length > 0 && (
        <Card title="Avanzar el tratamiento">
          <div className="flex flex-wrap gap-3">
            {options.map((to) => (
              <form key={to} action={act(transitionFinding)} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="to" value={to} />
                {needsReason(to) && <label className="min-w-56">{t.common.reason}<input name="reason" required maxLength={1000} /></label>}
                <Button variant={to === "closed" ? "success" : to === "reopened" ? "danger" : "primary"}>→ {t.findingStatus[to]}</Button>
              </form>
            ))}
          </div>
          {isNc && status === "pending_verification" && (
            <p className="mt-3 text-xs text-slate-500">El cierre exige una verificación de eficacia con resultado eficaz y lo registra una persona con permiso. El sistema nunca cierra solo.</p>
          )}
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Datos del hallazgo" className="lg:col-span-2">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="sm:col-span-2"><dt className="text-slate-500">{t.common.description}</dt><dd className="whitespace-pre-wrap">{f.description}</dd></div>
            {f.objective_evidence && <div className="sm:col-span-2"><dt className="text-slate-500">Evidencia objetiva</dt><dd className="whitespace-pre-wrap">{f.objective_evidence}</dd></div>}
            <div><dt className="text-slate-500">Fuente</dt><dd>{t.findingSource[f.source as keyof typeof t.findingSource]}</dd></div>
            <div><dt className="text-slate-500">Detectado</dt><dd>{f.detected_on} · {name(f.detected_by)}</dd></div>
            <div><dt className="text-slate-500">{t.common.process}</dt><dd>{procRes.data ? `${procRes.data.code} · ${procRes.data.name}` : "—"}</dd></div>
            <div><dt className="text-slate-500">{t.common.requirement}</dt><dd>{reqRes.data ? `${reqRes.data.clause} · ${reqRes.data.title}` : "—"}</dd></div>
            <div><dt className="text-slate-500">{t.common.responsible}</dt><dd>{name(f.responsible_id)}</dd></div>
            <div><dt className="text-slate-500">{t.common.dueDate}</dt><dd>{f.due_date ?? "—"}</dd></div>
            {f.closed_at && <div className="sm:col-span-2"><dt className="text-slate-500">Cierre</dt><dd>{new Date(f.closed_at).toLocaleString("es-AR")} · {name(f.closed_by)}</dd></div>}
          </dl>
        </Card>

        <Card title="Evidencias">
          <ul className="mb-3 space-y-1 text-sm">
            {(files ?? []).length === 0 && <li className="text-slate-500">Sin archivos</li>}
            {(files ?? []).map((a) => <li key={a.id} className="truncate">📎 {a.file_name} <span className="text-xs text-slate-400">({Math.ceil(a.size_bytes / 1024)} KB)</span></li>)}
          </ul>
          {ctx.role !== "viewer" && (
            <form action={act(uploadEvidence)} className="space-y-2">
              <input type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.pptx,.txt,.csv" />
              <Button variant="secondary" className="w-full">Adjuntar</Button>
              <p className="text-xs text-slate-500">PDF, imágenes u Office; hasta 25 MB.</p>
            </form>
          )}
        </Card>
      </div>

      {isNc && (
        <Card title="Análisis de causa raíz">
          <form action={act(saveRootCause)} className="space-y-4">
            <fieldset disabled={!ctx.perms.has("analysis.manage") || !editable} className="space-y-4">
              <label className="max-w-xs">Método
                <select name="method" defaultValue={rca?.method ?? "five_whys"}>
                  <option value="five_whys">{t.rcaMethod.five_whys}</option>
                  <option value="ishikawa">{t.rcaMethod.ishikawa}</option>
                  <option value="other">{t.rcaMethod.other}</option>
                </select>
              </label>
              <details open={!rca || rca.method === "five_whys"} className="rounded-md border border-slate-200 p-3">
                <summary className="cursor-pointer text-sm font-medium">5 porqués</summary>
                <div className="mt-3 space-y-2">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <label key={i}>¿Por qué? ({i + 1})<input name="why" defaultValue={whys[i] ?? ""} maxLength={500} /></label>
                  ))}
                </div>
              </details>
              <details open={rca?.method === "ishikawa"} className="rounded-md border border-slate-200 p-3">
                <summary className="cursor-pointer text-sm font-medium">Ishikawa (6 categorías)</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {ISHIKAWA_CATEGORIES.map((c) => (
                    <label key={c}>{t.ishikawa[c]}<textarea name={`cat_${c}`} rows={2} defaultValue={cats[c] ?? ""} maxLength={2000} /></label>
                  ))}
                </div>
              </details>
              <label>Causa raíz concluida<textarea name="root_cause" rows={2} defaultValue={rca?.root_cause ?? ""} maxLength={3000} placeholder="Obligatoria para pasar a 'Acción definida'." /></label>
              <Button variant="secondary">{t.common.save}</Button>
            </fieldset>
          </form>
        </Card>
      )}

      <Card title="Corrección y acciones">
        <p className="mb-3 text-xs text-slate-500">La <b>corrección</b> elimina la no conformidad detectada; la <b>acción correctiva</b> elimina su causa para que no se repita. Completar acciones no cierra el hallazgo.</p>
        <ul className="divide-y divide-slate-100">
          {(actions ?? []).length === 0 && <li className="py-2 text-sm text-slate-500">{t.common.empty}</li>}
          {(actions ?? []).map((a) => {
            const canUpdate = editable && (ctx.perms.has("action.manage") || a.responsible_id === ctx.user.id);
            const open = a.status === "pending" || a.status === "in_progress";
            return (
              <li key={a.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={a.kind === "corrective" ? "info" : "neutral"}>{t.actionKind[a.kind as keyof typeof t.actionKind]}</Badge>
                  <Badge tone={a.status === "implemented" ? "ok" : isOverdue(a.due_date) && open ? "bad" : "warn"}>{t.actionStatus[a.status as keyof typeof t.actionStatus]}</Badge>
                  <span className="font-medium">{a.description}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">{name(a.responsible_id)} · {t.common.dueDate}: {a.due_date ?? "—"}</p>
                {a.implementation_notes && <p className="mt-1 text-xs text-slate-600">Implementada el {a.implemented_at}: {a.implementation_notes}</p>}
                {canUpdate && open && (
                  <form action={implementAction.bind(null, slug, id, a.id)} className="mt-2 grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
                    <label>Fecha<input type="date" name="implemented_at" required defaultValue={new Date().toISOString().slice(0, 10)} /></label>
                    <label>Qué se hizo<input name="implementation_notes" required maxLength={3000} /></label>
                    <Button variant="success">Marcar implementada</Button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
        {ctx.perms.has("action.manage") && editable && (
          <form action={act(addAction)} className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <label>Tipo<select name="kind" defaultValue={isNc ? "corrective" : "improvement"}>{ACTION_KINDS.map((k) => <option key={k} value={k}>{t.actionKind[k]}</option>)}</select></label>
            <label className="lg:col-span-3">{t.common.description}<input name="description" required maxLength={2000} /></label>
            <label>{t.common.responsible}<select name="responsible_id" defaultValue=""><option value="">{t.common.none}</option>{assignable.map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}</select></label>
            <label>{t.common.dueDate}<input type="date" name="due_date" /></label>
            <div className="flex items-end"><Button variant="secondary">{t.common.add}</Button></div>
          </form>
        )}
      </Card>

      {isNc && (
        <Card title="Verificación de eficacia">
          <ul className="mb-3 space-y-2 text-sm">
            {(checks ?? []).length === 0 && <li className="text-slate-500">Sin verificaciones registradas</li>}
            {(checks ?? []).map((c) => (
              <li key={c.id} className="rounded-md border border-slate-100 p-2">
                <Badge tone={c.result === "effective" ? "ok" : "bad"}>{t.effectiveness[c.result as "effective" | "not_effective"]}</Badge>
                <span className="ml-2 text-xs text-slate-500">{new Date(c.verified_at).toLocaleString("es-AR")} · {name(c.verified_by)}</span>
                <p className="mt-1"><b>Método:</b> {c.method}</p>
                <p><b>Evidencia:</b> {c.evidence}</p>
              </li>
            ))}
          </ul>
          {status === "pending_verification" && ctx.perms.has("verification.create") ? (
            <form action={act(addVerification)} className="grid gap-3 sm:grid-cols-2">
              <label>Método de verificación<input name="method" required maxLength={500} placeholder="Ej.: muestreo de 20 registros posteriores" /></label>
              <label>Resultado<select name="result" required defaultValue="effective"><option value="effective">{t.effectiveness.effective}</option><option value="not_effective">{t.effectiveness.not_effective}</option></select></label>
              <label className="sm:col-span-2">Evidencia<textarea name="evidence" rows={2} required maxLength={3000} /></label>
              <div><Button>Registrar verificación</Button></div>
            </form>
          ) : (
            <p className="text-xs text-slate-500">Se habilita cuando el hallazgo está pendiente de verificación.</p>
          )}
        </Card>
      )}

      <Card title="Historial de estados">
        <ol className="space-y-2 text-sm">
          {(history ?? []).map((h) => (
            <li key={h.id} className="flex flex-wrap gap-x-2">
              <span className="text-slate-500">{new Date(h.occurred_at).toLocaleString("es-AR")}</span>
              <span>{h.from_status ? `${t.findingStatus[h.from_status as FindingStatus]} → ` : ""}<b>{t.findingStatus[h.to_status as FindingStatus]}</b></span>
              <span className="text-slate-500">· {name(h.actor_id)}</span>
              {h.reason && <span className="w-full text-xs text-slate-600">“{h.reason}”</span>}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
