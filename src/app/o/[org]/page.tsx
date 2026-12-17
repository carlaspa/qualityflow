import { Card, Stat } from "@/components/ui";
import { getT } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import { FINDING_STATUSES } from "@/lib/domain/findings";

type Summary = {
  open_nonconformities: number; open_observations: number; pending_verification: number;
  overdue_findings: number; pending_actions: number; overdue_actions: number; documents_review_due: number;
  by_status: Record<string, number>; monthly: { month: string; opened: number; closed: number }[];
};

export default async function Dashboard({ params, searchParams }: {
  params: Promise<{ org: string }>; searchParams: Promise<{ process?: string }>;
}) {
  const { org: slug } = await params;
  const { process } = await searchParams;
  const { ctx, t } = await getT(slug);
  const supabase = await createClient();
  const [{ data: summary, error }, { data: processes }] = await Promise.all([
    supabase.rpc("dashboard_summary", { p_org: ctx.org.id, p_process: process || null }),
    supabase.from("processes").select("id, name").eq("organization_id", ctx.org.id).order("name"),
  ]);
  if (error) throw new Error(error.message);
  const s = summary as Summary;
  const base = `/o/${slug}`;
  const maxMonth = Math.max(1, ...s.monthly.map((m) => Math.max(m.opened, m.closed)));
  const totalByStatus = Math.max(1, ...Object.values(s.by_status));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold text-brand-900">{t.nav.dashboard}</h1>
        <form className="flex items-end gap-2">
          <label className="min-w-48">{t.common.process}
            <select name="process" defaultValue={process ?? ""}>
              <option value="">{t.common.all}</option>
              {(processes ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">{t.common.filter}</button>
        </form>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t.dashboard.openNc} value={s.open_nonconformities} tone="warn" href={`${base}/findings?kind=nonconformity&open=1`} />
        <Stat label={t.dashboard.pendingVerification} value={s.pending_verification} href={`${base}/findings?status=pending_verification`} />
        <Stat label={t.dashboard.overdueActions} value={s.overdue_actions} tone="bad" href={`${base}/actions`} />
        <Stat label={t.dashboard.overdueFindings} value={s.overdue_findings} tone="bad" href={`${base}/findings?overdue=1`} />
        <Stat label={t.dashboard.openObs} value={s.open_observations} />
        <Stat label={t.dashboard.pendingActions} value={s.pending_actions} />
        <Stat label={t.dashboard.docsReview} value={s.documents_review_due} tone="warn" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={t.dashboard.monthly}>
          <svg viewBox="0 0 480 200" className="w-full" role="img" aria-label={t.dashboard.monthly}>
            {s.monthly.map((m, i) => {
              const x = 16 + i * 38;
              const ho = (m.opened / maxMonth) * 150;
              const hc = (m.closed / maxMonth) * 150;
              return (
                <g key={m.month}>
                  <rect x={x} y={170 - ho} width={14} height={ho} rx={2} className="fill-brand-600"><title>{`${m.month}: ${m.opened}`}</title></rect>
                  <rect x={x + 15} y={170 - hc} width={14} height={hc} rx={2} className="fill-ok"><title>{`${m.month}: ${m.closed}`}</title></rect>
                  <text x={x + 14} y={188} textAnchor="middle" className="fill-slate-500 text-[10px]">{m.month.slice(5)}</text>
                </g>
              );
            })}
            <line x1="10" x2="470" y1="170" y2="170" className="stroke-slate-300" />
          </svg>
          <div className="mt-2 flex gap-4 text-xs text-slate-600">
            <span className="flex items-center gap-1"><i className="inline-block h-2 w-3 rounded-sm bg-brand-600" />{t.dashboard.opened}</span>
            <span className="flex items-center gap-1"><i className="inline-block h-2 w-3 rounded-sm bg-ok" />{t.dashboard.closedLbl}</span>
          </div>
        </Card>
        <Card title={t.dashboard.byStatus}>
          <ul className="space-y-2">
            {FINDING_STATUSES.map((st) => {
              const n = s.by_status[st] ?? 0;
              return (
                <li key={st} className="grid grid-cols-[10rem_1fr_2rem] items-center gap-2 text-sm">
                  <a className="truncate hover:underline" href={`${base}/findings?status=${st}`}>{t.findingStatus[st]}</a>
                  <span className="h-2 rounded-full bg-slate-100"><span className={`block h-2 rounded-full ${st === "closed" ? "bg-ok" : st === "reopened" ? "bg-bad" : "bg-brand-600"}`} style={{ width: `${(n / totalByStatus) * 100}%` }} /></span>
                  <span className="text-right tabular-nums">{n}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </div>
  );
}
