import { Badge, Card } from "@/components/ui";
import { getT } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { isOverdue } from "@/lib/domain/findings";

export const metadata = { title: "Mis acciones" };

export default async function MyActions({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const { ctx, t } = await getT(slug);
  const supabase = await createClient();
  const { data: actions } = await supabase
    .from("finding_actions")
    .select("id, kind, description, status, due_date, finding_id")
    .eq("organization_id", ctx.org.id).eq("responsible_id", ctx.user.id)
    .in("status", ["pending", "in_progress"]).order("due_date", { ascending: true, nullsFirst: false });
  const ids = [...new Set((actions ?? []).map((a) => a.finding_id))];
  const { data: findings } = ids.length
    ? await supabase.from("findings").select("id, code, title").in("id", ids)
    : { data: [] as { id: string; code: string; title: string }[] };
  const byId = new Map((findings ?? []).map((f) => [f.id, f]));

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold text-brand-900">{t.nav.actions}</h1>
      <Card>
        {(actions ?? []).length === 0 ? <p className="text-sm text-slate-500">No tenés acciones pendientes.</p> : (
          <ul className="divide-y divide-slate-100">
            {actions!.map((a) => {
              const f = byId.get(a.finding_id);
              return (
                <li key={a.id} className="py-3">
                  <a href={`/o/${slug}/findings/${a.finding_id}`} className="block hover:underline">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-mono text-xs text-slate-500">{f?.code}</span>
                      <Badge tone={isOverdue(a.due_date) ? "bad" : "warn"}>{isOverdue(a.due_date) ? t.common.overdue : t.actionStatus[a.status as "pending"]}</Badge>
                      <span className="font-medium">{a.description}</span>
                    </div>
                    <p className="text-xs text-slate-500">{t.actionKind[a.kind as "corrective"]} · {t.common.dueDate}: {a.due_date ?? "—"} · {f?.title}</p>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
