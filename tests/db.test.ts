/**
 * Pruebas de la base de datos de QUALITYFLOW sobre Postgres real (PGlite).
 * Verifican aislamiento entre clientes, permisos, máquina de estados de
 * hallazgos, gestión documental, cola de trabajos y registro de auditoría.
 *
 * Ejecutar: npm run test:db
 */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const MIGRATIONS_DIR = join(__dirname, "..", "supabase", "migrations");
// Las migraciones que dependen de servicios exclusivos de Supabase
// (Storage, pg_cron, Vault) se excluyen de la prueba local.
const PLATFORM_ONLY = /(_supabase_platform|_worker_schedule)\.sql$/;

let db: PGlite;

const U = {
  ana: "00000000-0000-0000-0000-00000000000a", // titular org A (consultora)
  beto: "00000000-0000-0000-0000-00000000000b", // titular org B (otro cliente)
  carla: "00000000-0000-0000-0000-00000000000c", // responsable de calidad en A
  dario: "00000000-0000-0000-0000-00000000000d", // responsable de proceso en A
  eva: "00000000-0000-0000-0000-00000000000e", // consulta en A
};

async function as(uid: string | null) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ""}', false);`);
  await db.exec(uid ? "set role authenticated;" : "set role service_role;");
}
async function asSuperuserWithoutUser() {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
}
async function q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}
async function one<T = any>(sql: string, params: unknown[] = []): Promise<T> {
  const rows = await q<T>(sql, params);
  return rows[0];
}
async function fails(sql: string, params: unknown[], pattern: RegExp) {
  await expect(db.query(sql, params)).rejects.toThrow(pattern);
}
async function transition(id: string, to: string, reason?: string) {
  return one(`select * from public.transition_finding($1, $2::public.finding_status, $3)`, [id, to, reason ?? null]);
}

let orgA: string, orgB: string, accountA: string;
let processA: string, processB: string;

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(readFileSync(join(__dirname, "supabase_stub.sql"), "utf8"));
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && !PLATFORM_ONLY.test(f)).sort();
  for (const f of files) await db.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));

  for (const [name, id] of Object.entries(U)) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${name}@ejemplo.com`]);
  }
});

describe("alta y aislamiento multiempresa", () => {
  it("crea cuenta, organización y membresía de administrador", async () => {
    await as(U.ana);
    orgA = (await one(`select public.create_account_with_org('Consultora Ana', 'consultancy', 'Metalúrgica Norte', 'metalurgica-norte') as id`)).id;
    accountA = (await one(`select account_id from public.organizations where id = $1`, [orgA])).account_id;
    const m = await one(`select role from public.memberships where organization_id = $1 and user_id = $2`, [orgA, U.ana]);
    expect(m.role).toBe("org_admin");
    const reqs = await one(`select count(*)::int n from public.requirement_refs where organization_id = $1`, [orgA]);
    expect(reqs.n).toBe(28);

    await as(U.beto);
    orgB = (await one(`select public.create_account_with_org('Plásticos Sur', 'company', 'Plásticos Sur', 'plasticos-sur') as id`)).id;
  });

  it("cada usuario ve solo sus organizaciones", async () => {
    await as(U.ana);
    expect((await q(`select id from public.organizations`)).map((r) => r.id)).toEqual([orgA]);
    await as(U.beto);
    expect((await q(`select id from public.organizations`)).map((r) => r.id)).toEqual([orgB]);
  });

  it("un consultor administra varias organizaciones sin mezclarlas", async () => {
    await as(U.ana);
    const orgA2 = (await one(`select public.create_organization($1, 'Alimentos Delta', 'alimentos-delta') as id`, [accountA])).id;
    const orgs = await q(`select id from public.organizations order by created_at`);
    expect(orgs.map((r) => r.id)).toEqual([orgA, orgA2]);
  });

  it("el plan limita la cantidad de organizaciones", async () => {
    await as(U.beto);
    const acc = (await one(`select account_id from public.organizations where id = $1`, [orgB])).account_id;
    await fails(`select public.create_organization($1, 'Otra', 'otra-org')`, [acc], /permite hasta 1 organizaciones/);
  });

  it("nadie crea organizaciones en una cuenta ajena", async () => {
    await as(U.beto);
    await fails(`select public.create_organization($1, 'Intrusa', 'intrusa')`, [accountA], /titular de la cuenta/);
  });

  it("se suman miembros con roles", async () => {
    await as(U.ana);
    await q(`insert into public.memberships (organization_id, user_id, role) values
      ($1, $2, 'quality_manager'), ($1, $3, 'process_owner')`, [orgA, U.carla, U.dario]);
    // Eva entra por invitación
    await q(`insert into public.invitations (organization_id, email, role) values ($1, 'eva@ejemplo.com', 'viewer')`, [orgA]);
    await as(U.eva);
    expect((await one(`select public.accept_pending_invitations() as n`)).n).toBe(1);
    expect((await q(`select id from public.organizations`)).map((r) => r.id)).toEqual([orgA]);
  });

  it("un responsable de proceso no puede administrar miembros", async () => {
    await as(U.dario);
    await fails(`insert into public.memberships (organization_id, user_id, role) values ($1, $2, 'org_admin')`,
      [orgA, U.beto], /row-level security/);
  });

  it("procesos por organización", async () => {
    await as(U.carla);
    processA = (await one(`insert into public.processes (organization_id, code, name, owner_id)
      values ($1, 'P-COM', 'Compras', $2) returning id`, [orgA, U.dario])).id;
    await as(U.beto);
    processB = (await one(`insert into public.processes (organization_id, code, name)
      values ($1, 'P-PRD', 'Producción') returning id`, [orgB])).id;
  });

  it("no se puede asignar como responsable a alguien de otra organización", async () => {
    await as(U.carla);
    await fails(`insert into public.processes (organization_id, code, name, owner_id) values ($1, 'P-X', 'X', $2)`,
      [orgA, U.beto], /no pertenece a la organización/);
  });
});

let nc1: string;

describe("hallazgos: registro, códigos y aislamiento", () => {
  it("genera códigos correlativos por tipo", async () => {
    await as(U.carla);
    const codes: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await one(`insert into public.findings (organization_id, kind, severity, title, description, source, process_id, responsible_id, due_date)
        values ($1, 'nonconformity', 'minor', 'NC de prueba ' || $2, 'Descripción', 'internal_audit', $3, $4, current_date + 30)
        returning id, code, status`, [orgA, i, processA, U.dario]);
      codes.push(r.code);
      if (i === 0) nc1 = r.id;
      expect(r.status).toBe("open");
    }
    const year = new Date().getFullYear();
    expect(codes).toEqual([`NC-${year}-001`, `NC-${year}-002`, `NC-${year}-003`]);
    const obs = await one(`insert into public.findings (organization_id, kind, title, description, source)
      values ($1, 'observation', 'Obs', 'Desc', 'process_monitoring') returning code`, [orgA]);
    expect(obs.code).toBe(`OBS-${year}-001`);
  });

  it("no se puede forzar el estado ni el código al crear", async () => {
    await as(U.carla);
    const r = await one(`insert into public.findings (organization_id, kind, severity, title, description, source, status, code)
      values ($1, 'nonconformity', 'major', 'T', 'D', 'other', 'closed', 'TRUCHO-1') returning code, status`, [orgA]);
    expect(r.status).toBe("open");
    expect(r.code).not.toBe("TRUCHO-1");
  });

  it("una NC exige severidad", async () => {
    await as(U.carla);
    await fails(`insert into public.findings (organization_id, kind, title, description, source)
      values ($1, 'nonconformity', 'T', 'D', 'other')`, [orgA], /check constraint/);
  });

  it("otro cliente no ve ni escribe hallazgos ajenos", async () => {
    await as(U.beto);
    expect((await one(`select count(*)::int n from public.findings`)).n).toBe(0);
    expect((await one(`select count(*)::int n from public.findings where organization_id = $1`, [orgA])).n).toBe(0);
    await fails(`insert into public.findings (organization_id, kind, severity, title, description, source)
      values ($1, 'nonconformity', 'minor', 'T', 'D', 'other')`, [orgA], /row-level security/);
    const upd = await db.query(`update public.findings set title = 'hackeado' where id = $1`, [nc1]);
    expect(upd.affectedRows).toBe(0);
  });

  it("no se puede vincular un proceso de otra organización", async () => {
    await as(U.carla);
    await fails(`insert into public.findings (organization_id, kind, severity, title, description, source, process_id)
      values ($1, 'nonconformity', 'minor', 'T', 'D', 'other', $2)`, [orgA, processB], /foreign key/);
  });

  it("un usuario de consulta lee pero no registra", async () => {
    await as(U.eva);
    expect((await one(`select count(*)::int n from public.findings`)).n).toBeGreaterThan(0);
    await fails(`insert into public.findings (organization_id, kind, title, description, source)
      values ($1, 'observation', 'T', 'D', 'other')`, [orgA], /row-level security/);
  });
});

describe("ciclo de una no conformidad", () => {
  it("no se puede saltar del registro al cierre", async () => {
    await as(U.carla);
    await fails(`select public.transition_finding($1, 'closed', 'fin')`, [nc1], /Transición no permitida/);
  });

  it("pasar a 'acción definida' exige causa raíz y acción correctiva", async () => {
    await as(U.dario); // responsable asignado: puede mover el estado
    await transition(nc1, "in_analysis");
    await fails(`select public.transition_finding($1, 'action_defined')`, [nc1], /análisis de causa/);

    await q(`insert into public.root_cause_analyses (organization_id, finding_id, method, data, root_cause)
      values ($1, $2, 'five_whys', '{"whys":["Falta control de recepción","No hay instructivo"]}', 'No existe instructivo de recepción')`, [orgA, nc1]);
    await fails(`select public.transition_finding($1, 'action_defined')`, [nc1], /al menos una acción correctiva/);

    await as(U.carla);
    await q(`insert into public.finding_actions (organization_id, finding_id, kind, description, responsible_id, due_date)
      values ($1, $2, 'correction', 'Segregar lote observado', $3, current_date + 2),
             ($1, $2, 'corrective', 'Redactar instructivo de recepción', $3, current_date + 20)`, [orgA, nc1, U.dario]);
    await as(U.dario);
    expect((await transition(nc1, "action_defined")).status).toBe("action_defined");
    expect((await transition(nc1, "in_implementation")).status).toBe("in_implementation");
  });

  it("no pasa a verificación con acciones pendientes ni sin evidencia de implementación", async () => {
    await as(U.dario);
    await fails(`select public.transition_finding($1, 'pending_verification')`, [nc1], /sin implementar/);
    await fails(`update public.finding_actions set status = 'implemented' where finding_id = $1 and kind = 'corrective'`,
      [nc1], /check constraint/);
    await q(`update public.finding_actions set status = 'implemented', implemented_at = current_date,
      implementation_notes = 'Instructivo IT-REC-01 aprobado y difundido' where finding_id = $1`, [nc1]);
    expect((await transition(nc1, "pending_verification")).status).toBe("pending_verification");
  });

  it("el responsable de proceso no puede cerrar", async () => {
    await as(U.dario);
    const upd = await db.query(`select public.transition_finding($1, 'closed', 'listo')`, [nc1]).catch((e) => e);
    expect(String(upd)).toMatch(/permiso para cerrar|Una no conformidad solo se cierra/);
  });

  it("no se cierra sin verificación de eficacia", async () => {
    await as(U.carla);
    await fails(`select public.transition_finding($1, 'closed', 'cerrar')`, [nc1], /verificación de eficacia/);
  });

  it("una verificación no eficaz reabre el hallazgo", async () => {
    await as(U.carla);
    await q(`insert into public.effectiveness_checks (organization_id, finding_id, method, result, evidence)
      values ($1, $2, 'Muestreo de 10 recepciones', 'not_effective', '3 de 10 sin control')`, [orgA, nc1]);
    expect((await one(`select status from public.findings where id = $1`, [nc1])).status).toBe("reopened");
  });

  it("nadie puede firmar una verificación en nombre de otro", async () => {
    await as(U.carla);
    // Rearmar el ciclo hasta pendiente de verificación
    await transition(nc1, "in_analysis");
    await q(`update public.root_cause_analyses set root_cause = 'Instructivo sin capacitación' where finding_id = $1`, [nc1]);
    await q(`insert into public.finding_actions (organization_id, finding_id, kind, description, responsible_id, status, implemented_at, implementation_notes)
      values ($1, $2, 'corrective', 'Capacitar al personal de recepción', $3, 'implemented', current_date, 'Capacitación del 10/12 con registro de asistencia')`,
      [orgA, nc1, U.dario]);
    await transition(nc1, "action_defined");
    await transition(nc1, "in_implementation");
    await transition(nc1, "pending_verification");
    const chk = await one(`insert into public.effectiveness_checks (organization_id, finding_id, method, result, evidence, verified_by)
      values ($1, $2, 'Muestreo de 20 recepciones', 'effective', '20 de 20 con control', $3) returning verified_by`, [orgA, nc1, U.ana]);
    expect(chk.verified_by).toBe(U.carla);
  });

  it("un proceso automático no puede cerrar, ni con privilegios máximos", async () => {
    await as(null); // service_role, como un cron o el worker
    await fails(`update public.findings set status = 'closed' where id = $1`, [nc1], /usuario autenticado/);
    await asSuperuserWithoutUser();
    await fails(`update public.findings set status = 'closed' where id = $1`, [nc1], /usuario autenticado/);
  });

  it("el cierre exige motivo y lo registra una persona con permiso", async () => {
    await as(U.carla);
    await fails(`select public.transition_finding($1, 'closed')`, [nc1], /motivo/);
    const r = await transition(nc1, "closed", "Eficacia verificada en muestreo de 20 recepciones");
    expect(r.status).toBe("closed");
    expect(r.closed_by).toBe(U.carla);
    expect(r.closed_at).not.toBeNull();
  });

  it("un hallazgo cerrado no se edita; se reabre con motivo", async () => {
    await as(U.carla);
    await fails(`update public.findings set title = 'cambio' where id = $1`, [nc1], /cerrado no se modifica/);
    await fails(`select public.transition_finding($1, 'reopened')`, [nc1], /motivo/);
    expect((await transition(nc1, "reopened", "Nueva recurrencia detectada")).status).toBe("reopened");
  });

  it("deja el historial completo de estados", async () => {
    await as(U.eva);
    const t = await q(`select to_status from public.finding_transitions where finding_id = $1 order by id`, [nc1]);
    expect(t.map((r) => r.to_status)).toEqual([
      "open", "in_analysis", "action_defined", "in_implementation", "pending_verification",
      "reopened", "in_analysis", "action_defined", "in_implementation", "pending_verification",
      "closed", "reopened",
    ]);
  });

  it("las observaciones se cierran con motivo, sin verificación de eficacia", async () => {
    await as(U.carla);
    const obs = await one(`select id from public.findings where organization_id = $1 and kind = 'observation'`, [orgA]);
    expect((await transition(obs.id, "closed", "Tratada en reunión de proceso")).status).toBe("closed");
  });
});

describe("registro de auditoría", () => {
  it("guarda quién cambió qué", async () => {
    await as(U.ana);
    const rows = await q(`select actor_id, action, changes from public.audit_log
      where table_name = 'findings' and record_id = $1 and action = 'UPDATE' order by id`, [nc1]);
    expect(rows.length).toBeGreaterThan(5);
    const closing = rows.find((r) => r.changes?.status?.new === "closed");
    expect(closing.actor_id).toBe(U.carla);
  });

  it("nadie puede borrar ni alterar el registro", async () => {
    await as(U.ana);
    await fails(`delete from public.audit_log`, [], /permission denied/);
    await fails(`update public.audit_log set actor_id = null`, [], /permission denied/);
  });

  it("otro cliente no ve el registro ajeno; consulta tampoco", async () => {
    await as(U.beto);
    expect((await one(`select count(*)::int n from public.audit_log where organization_id = $1`, [orgA])).n).toBe(0);
    await as(U.eva);
    expect((await one(`select count(*)::int n from public.audit_log`)).n).toBe(0);
  });
});

describe("gestión documental", () => {
  let doc: string, v1: string, v2: string;
  const sha = "a".repeat(64);

  it("crea documento con código automático y versión en borrador", async () => {
    await as(U.dario);
    const d = await one(`insert into public.documents (organization_id, title, doc_type, process_id, owner_id)
      values ($1, 'Recepción de materiales', 'instruction', $2, $3) returning id, code, status`, [orgA, processA, U.dario]);
    doc = d.id;
    expect(d.code).toMatch(/^IT-\d{4}-001$/);
    expect(d.status).toBe("draft");
    v1 = (await one(`insert into public.document_versions (organization_id, document_id, change_summary)
      values ($1, $2, 'Emisión inicial') returning id, version_label`, [orgA, doc])).id;
  });

  it("no se envía a revisión sin archivo", async () => {
    await as(U.dario);
    await fails(`update public.document_versions set status = 'in_review' where id = $1`, [v1], /necesita un archivo/);
    const att = await one(`insert into public.attachments (organization_id, entity_type, entity_id, storage_path, file_name, mime_type, size_bytes, sha256)
      values ($1, 'document_version', $2, $3, 'IT.pdf', 'application/pdf', 1024, $4) returning id`, [orgA, v1, `${orgA}/document_version/${v1}/IT.pdf`, sha]);
    await q(`update public.document_versions set attachment_id = $1, status = 'in_review' where id = $2`, [att.id, v1]);
  });

  it("un adjunto no puede guardarse en la carpeta de otra organización", async () => {
    await as(U.dario);
    await fails(`insert into public.attachments (organization_id, entity_type, entity_id, storage_path, file_name, mime_type, size_bytes, sha256)
      values ($1, 'finding', $2, $3, 'y.pdf', 'application/pdf', 10, $4)`, [orgA, nc1, `${orgB}/x/y.pdf`, sha], /check constraint/);
  });

  it("el responsable de proceso no aprueba; calidad sí", async () => {
    await as(U.dario);
    await fails(`update public.document_versions set status = 'approved' where id = $1`, [v1], /permiso para aprobar/);
    await as(U.carla);
    await q(`update public.document_versions set status = 'approved' where id = $1`, [v1]);
    const d = await one(`select status, current_version_id, next_review_on from public.documents where id = $1`, [doc]);
    expect(d.status).toBe("current");
    expect(d.current_version_id).toBe(v1);
    expect(d.next_review_on).not.toBeNull();
  });

  it("una versión aprobada no se edita", async () => {
    await as(U.carla);
    await fails(`update public.document_versions set change_summary = 'otro' where id = $1`, [v1], /borrador/);
  });

  it("aprobar una versión nueva deja obsoleta la anterior", async () => {
    await as(U.dario);
    v2 = (await one(`insert into public.document_versions (organization_id, document_id, change_summary)
      values ($1, $2, 'Se agrega control de temperatura') returning id, version_label`, [orgA, doc])).id;
    const att = await one(`insert into public.attachments (organization_id, entity_type, entity_id, storage_path, file_name, mime_type, size_bytes, sha256)
      values ($1, 'document_version', $2, $3, 'IT.pdf', 'application/pdf', 2048, $4) returning id`, [orgA, v2, `${orgA}/document_version/${v2}/IT.pdf`, sha]);
    await q(`update public.document_versions set attachment_id = $1, status = 'in_review' where id = $2`, [att.id, v2]);
    await as(U.carla);
    await q(`update public.document_versions set status = 'approved' where id = $1`, [v2]);
    const vs = await q(`select id, status, obsoleted_at from public.document_versions where document_id = $1 order by created_at`, [doc]);
    expect(vs.map((v) => v.status)).toEqual(["obsolete", "approved"]);
    expect(vs[0].obsoleted_at).not.toBeNull();
    expect((await one(`select current_version_id from public.documents where id = $1`, [doc])).current_version_id).toBe(v2);
  });

  it("si la organización lo exige, nadie aprueba lo que elaboró", async () => {
    await as(U.ana);
    await q(`update public.organizations set settings = settings || '{"require_approval_segregation": true}' where id = $1`, [orgA]);
    await as(U.carla);
    const d = await one(`insert into public.documents (organization_id, title, doc_type) values ($1, 'Política de calidad', 'policy') returning id`, [orgA]);
    const v = await one(`insert into public.document_versions (organization_id, document_id, change_summary) values ($1, $2, 'Inicial') returning id`, [orgA, d.id]);
    const att = await one(`insert into public.attachments (organization_id, entity_type, entity_id, storage_path, file_name, mime_type, size_bytes, sha256)
      values ($1, 'document_version', $2, $3, 'PO.pdf', 'application/pdf', 10, $4) returning id`, [orgA, v.id, `${orgA}/document_version/${v.id}/PO.pdf`, sha]);
    await q(`update public.document_versions set attachment_id = $1, status = 'in_review' where id = $2`, [att.id, v.id]);
    await fails(`update public.document_versions set status = 'approved' where id = $1`, [v.id], /persona distinta/);
    await as(U.ana);
    await q(`update public.document_versions set status = 'approved' where id = $1`, [v.id]);
  });
});

describe("automatizaciones y cola de trabajos", () => {
  it("avisa al responsable cuando se le asigna un hallazgo", async () => {
    await as(U.dario);
    const n = await q(`select event_type, title from public.notifications where event_type = 'finding.assigned'`);
    expect(n.length).toBeGreaterThanOrEqual(3);
    await as(U.carla);
    expect((await one(`select count(*)::int n from public.notifications where user_id = $1`, [U.dario])).n).toBe(0);
  });

  it("sin Drive conectado no se encola sincronización", async () => {
    await as(null);
    expect((await one(`select count(*)::int n from public.integration_jobs where kind like 'drive.%'`)).n).toBe(0);
  });

  it("con Drive conectado, cada hallazgo encola su sincronización", async () => {
    await as(null);
    await q(`insert into public.integration_connections (organization_id, provider, status, account_email)
      values ($1, 'google_drive', 'active', 'calidad@metalurgica.com')`, [orgA]);
    await as(U.carla);
    await q(`insert into public.findings (organization_id, kind, severity, title, description, source)
      values ($1, 'nonconformity', 'major', 'Calibración vencida', 'Balanza B-02 con calibración vencida', 'external_audit')`, [orgA]);
    await as(null);
    expect((await one(`select count(*)::int n from public.integration_jobs where kind = 'drive.sync_finding'`)).n).toBe(1);
  });

  it("reintenta con espera creciente y al sexto fallo avisa al administrador", async () => {
    await as(null);
    const delays: number[] = [];
    let job: any;
    for (let i = 1; i <= 6; i++) {
      await q(`update public.integration_jobs set next_run_at = now() where kind = 'drive.sync_finding'`);
      job = await one(`select * from app.claim_jobs(1000) where kind = 'drive.sync_finding'`);
      expect(job.attempts).toBe(i);
      await q(`select app.fail_job($1, 'Google 503')`, [job.id]);
      const r = await one(`select status, round(extract(epoch from next_run_at - now()) / 60)::int mins
        from public.integration_jobs where id = $1`, [job.id]);
      if (i < 6) { expect(r.status).toBe("queued"); delays.push(r.mins); }
      else expect(r.status).toBe("failed");
    }
    expect(delays).toEqual([1, 5, 30, 120, 720]);
    await as(U.ana);
    const n = await q(`select title from public.notifications where event_type = 'integration.failed'`);
    expect(n.length).toBe(1);
    await q(`select public.retry_job($1)`, [job.id]);
    await as(null);
    expect((await one(`select status, attempts from public.integration_jobs where id = $1`, [job.id]))).toMatchObject({ status: "queued", attempts: 0 });
  });

  it("solo el administrador ve la cola; nadie ve los tokens", async () => {
    await as(U.dario);
    expect((await one(`select count(*)::int n from public.integration_jobs`)).n).toBe(0);
    await fails(`select * from public.integration_secrets`, [], /permission denied/);
    await fails(`select * from app.claim_jobs(1)`, [], /permission denied/);
    await fails(`select * from public.worker_claim_jobs(1)`, [], /permission denied/);
  });

  it("las alertas diarias avisan vencimientos sin cambiar ningún estado", async () => {
    await as(U.carla);
    const f = await one(`select id from public.findings where organization_id = $1 and code like 'NC-%-002'`, [orgA]);
    await q(`insert into public.finding_actions (organization_id, finding_id, kind, description, responsible_id, due_date)
      values ($1, $2, 'corrective', 'Acción vencida', $3, current_date - 1)`, [orgA, f.id, U.dario]);
    await as(null);
    const before = await q(`select id, status from public.findings order by id`);
    const n = (await one(`select app.daily_alerts() as n`)).n;
    expect(n).toBeGreaterThanOrEqual(1);
    const after = await q(`select id, status from public.findings order by id`);
    expect(after).toEqual(before);
  });
});

describe("panel de control", () => {
  it("resume la organización y respeta el aislamiento", async () => {
    await as(U.eva);
    const s = (await one(`select public.dashboard_summary($1) as s`, [orgA])).s;
    expect(s.open_nonconformities).toBeGreaterThanOrEqual(3);
    expect(s.overdue_actions).toBeGreaterThanOrEqual(1);
    expect(s.monthly).toHaveLength(12);
    await as(U.beto);
    const other = (await one(`select public.dashboard_summary($1) as s`, [orgA])).s;
    expect(other.open_nonconformities).toBe(0);
    expect(other.by_status).toEqual({});
  });
});
