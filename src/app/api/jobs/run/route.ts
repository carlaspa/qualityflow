import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";

/**
 * Worker de la cola integration_jobs. Lo invoca pg_cron cada minuto
 * (migración 0005) con el encabezado Authorization: Bearer CRON_SECRET.
 * Nunca cambia estados de hallazgos: solo envía correos y sincroniza
 * archivos.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Job = { id: number; organization_id: string; kind: string; payload: Record<string, unknown>; attempts: number };
class PauseError extends Error {}

function authorized(req: NextRequest): boolean {
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${env.cronSecret()}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function sendEmail(job: Job, admin: ReturnType<typeof createAdminClient>) {
  const p = job.payload as { user_id: string; title: string; body?: string; link?: string };
  const key = env.resendKey();
  if (!key) return "omitido: RESEND_API_KEY no configurada";
  const { data: profile, error } = await admin.from("profiles").select("email, full_name").eq("id", p.user_id).single();
  if (error || !profile?.email) throw new Error("Usuario sin correo");
  const link = p.link ? `${env.appUrl()}${p.link}` : env.appUrl();
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `job-${job.id}` },
    body: JSON.stringify({
      from: env.emailFrom(),
      to: [profile.email],
      subject: p.title,
      html: `<p>${escape(p.body ?? "")}</p><p><a href="${escape(link)}">Abrir en QUALITYFLOW</a></p>`,
      text: `${p.body ?? ""}\n\n${link}`,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return "enviado";
}

async function handle(job: Job, admin: ReturnType<typeof createAdminClient>): Promise<string> {
  switch (job.kind) {
    case "email.notify":
      return sendEmail(job, admin);
    case "drive.sync_finding":
    case "drive.copy_attachment":
    case "drive.sync_document_version":
      // Etapa 5. Se pausa sin perder el trabajo; se reanuda al implementar la integración.
      throw new PauseError("Integración con Google Drive pendiente (etapa 5)");
    default:
      throw new PauseError(`Tipo de trabajo desconocido: ${job.kind}`);
  }
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const { data: jobs, error } = await admin.rpc("worker_claim_jobs", { p_limit: 20 });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results: { id: number; kind: string; result: string }[] = [];
  for (const job of (jobs ?? []) as Job[]) {
    try {
      const r = await handle(job, admin);
      await admin.rpc("worker_complete_job", { p_id: job.id });
      results.push({ id: job.id, kind: job.kind, result: r });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await admin.rpc("worker_fail_job", { p_id: job.id, p_error: msg, p_pause: e instanceof PauseError });
      results.push({ id: job.id, kind: job.kind, result: `error: ${msg}` });
    }
  }
  return NextResponse.json({ processed: results.length, results });
}
