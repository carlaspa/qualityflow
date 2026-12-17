-- =====================================================================
-- QUALITYFLOW · 0004 · Integraciones, cola de trabajos, notificaciones
-- y panel de control.
-- La cola (outbox) desacopla Google Drive y el correo: si fallan,
-- el registro ya quedó guardado y el trabajo se reintenta.
-- =====================================================================

create table public.integration_connections (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  provider         text not null check (provider in ('google_drive')),
  status           text not null default 'pending'
                   check (status in ('pending','active','needs_reconnect','disconnected')),
  account_email    text,
  root_folder_id   text,
  folder_map       jsonb not null default '{}'::jsonb,
  connected_by     uuid references auth.users(id),
  connected_at     timestamptz,
  updated_at       timestamptz not null default now(),
  unique (organization_id, provider)
);

-- Tokens cifrados en la aplicación (AES-256-GCM). RLS sin políticas y
-- sin privilegios: solo la clave de servicio del servidor accede.
create table public.integration_secrets (
  connection_id            uuid primary key references public.integration_connections(id) on delete cascade,
  encrypted_refresh_token  text not null,
  key_version              int not null default 1,
  updated_at               timestamptz not null default now()
);

create table public.integration_jobs (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  kind             text not null,
  payload          jsonb not null default '{}'::jsonb,
  status           text not null default 'queued'
                   check (status in ('queued','running','done','failed','paused')),
  attempts         int not null default 0,
  max_attempts     int not null default 6,
  next_run_at      timestamptz not null default now(),
  locked_at        timestamptz,
  last_error       text,
  idempotency_key  text unique,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index integration_jobs_ready_idx on public.integration_jobs(next_run_at) where status = 'queued';

create table public.drive_links (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  entity_type      text not null,
  entity_id        uuid not null,
  kind             text not null default 'main',
  drive_file_id    text not null,
  web_view_link    text,
  created_at       timestamptz not null default now(),
  unique (entity_type, entity_id, kind)
);

create table public.notifications (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  event_type       text not null,
  title            text not null,
  body             text,
  link             text,
  read_at          timestamptz,
  created_at       timestamptz not null default now()
);
create index notifications_user_idx on public.notifications(user_id, created_at desc) where read_at is null;

create table public.notification_preferences (
  user_id          uuid not null references auth.users(id) on delete cascade,
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  event_type       text not null,
  channel          text not null check (channel in ('email','in_app')),
  enabled          boolean not null default true,
  primary key (user_id, organization_id, event_type, channel)
);

-- ---------------------------------------------------------------------
-- Encolar trabajos
-- ---------------------------------------------------------------------
create or replace function app.enqueue_job(p_org uuid, p_kind text, p_payload jsonb, p_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.integration_jobs (organization_id, kind, payload, idempotency_key)
  values (p_org, p_kind, p_payload, p_key)
  on conflict (idempotency_key) do nothing;
end $$;

create or replace function app.drive_active(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.integration_connections
                 where organization_id = p_org and provider = 'google_drive' and status = 'active');
$$;

-- Notificación in-app + correo (según preferencias; por defecto activas)
create or replace function app.notify(
  p_org uuid, p_user uuid, p_event text, p_title text, p_body text, p_link text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null then return; end if;
  if coalesce((select enabled from public.notification_preferences
               where user_id = p_user and organization_id = p_org
                 and event_type = p_event and channel = 'in_app'), true) then
    insert into public.notifications (organization_id, user_id, event_type, title, body, link)
    values (p_org, p_user, p_event, p_title, p_body, p_link);
  end if;
  if coalesce((select enabled from public.notification_preferences
               where user_id = p_user and organization_id = p_org
                 and event_type = p_event and channel = 'email'), true) then
    perform app.enqueue_job(p_org, 'email.notify',
      jsonb_build_object('user_id', p_user, 'event', p_event, 'title', p_title, 'body', p_body, 'link', p_link));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Automatizaciones disparadas por cambios
-- ---------------------------------------------------------------------
create or replace function app.findings_automation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_link text := format('/o/%s/findings/%s', new.organization_id, new.id);
begin
  if new.responsible_id is not null and new.responsible_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.responsible_id is distinct from old.responsible_id) then
    perform app.notify(new.organization_id, new.responsible_id, 'finding.assigned',
      format('Se le asignó el hallazgo %s', new.code), new.title, v_link);
  end if;
  if app.drive_active(new.organization_id)
     and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    perform app.enqueue_job(new.organization_id, 'drive.sync_finding',
      jsonb_build_object('finding_id', new.id, 'status', new.status),
      format('finding:%s:%s:%s', new.id, new.status, extract(epoch from now())::bigint));
  end if;
  return null;
end $$;

create trigger findings_automation after insert or update on public.findings
  for each row execute function app.findings_automation();

create or replace function app.actions_automation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_code text;
begin
  if new.responsible_id is not null and new.responsible_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.responsible_id is distinct from old.responsible_id) then
    select code into v_code from public.findings where id = new.finding_id;
    perform app.notify(new.organization_id, new.responsible_id, 'action.assigned',
      format('Nueva acción asignada (%s)', v_code), new.description,
      format('/o/%s/findings/%s', new.organization_id, new.finding_id));
  end if;
  return null;
end $$;

create trigger actions_automation after insert or update on public.finding_actions
  for each row execute function app.actions_automation();

create or replace function app.attachments_automation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.drive_active(new.organization_id) then
    perform app.enqueue_job(new.organization_id, 'drive.copy_attachment',
      jsonb_build_object('attachment_id', new.id), format('attachment:%s', new.id));
  end if;
  return null;
end $$;

create trigger attachments_automation after insert on public.attachments
  for each row execute function app.attachments_automation();

create or replace function app.versions_automation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.drive_active(new.organization_id) and new.status is distinct from old.status
     and new.status in ('approved','obsolete') then
    perform app.enqueue_job(new.organization_id, 'drive.sync_document_version',
      jsonb_build_object('version_id', new.id, 'status', new.status),
      format('version:%s:%s', new.id, new.status));
  end if;
  return null;
end $$;

create trigger versions_automation after update on public.document_versions
  for each row execute function app.versions_automation();

-- ---------------------------------------------------------------------
-- Worker: tomar, completar y fallar trabajos (solo service_role)
-- ---------------------------------------------------------------------
create or replace function app.claim_jobs(p_limit int default 10)
returns setof public.integration_jobs language plpgsql security definer set search_path = '' as $$
begin
  -- Trabajos que quedaron "running" más de 10 minutos (worker caído) vuelven a la cola.
  update public.integration_jobs set status = 'queued', locked_at = null
  where status = 'running' and locked_at < now() - interval '10 minutes';

  return query
  update public.integration_jobs j
     set status = 'running', locked_at = now(), attempts = j.attempts + 1, updated_at = now()
   where j.id in (
     select id from public.integration_jobs
     where status = 'queued' and next_run_at <= now()
     order by next_run_at, id
     limit p_limit
     for update skip locked
   )
  returning j.*;
end $$;

create or replace function app.complete_job(p_id bigint)
returns void language sql security definer set search_path = '' as $$
  update public.integration_jobs
     set status = 'done', locked_at = null, last_error = null, updated_at = now()
   where id = p_id;
$$;

-- Espera creciente: 1, 5, 30, 120 minutos y 12 horas.
create or replace function app.fail_job(p_id bigint, p_error text, p_pause boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j public.integration_jobs;
  v_delays int[] := array[1, 5, 30, 120, 720];
  r record;
begin
  select * into j from public.integration_jobs where id = p_id for update;
  if j.id is null then return; end if;

  if p_pause then
    update public.integration_jobs
       set status = 'paused', locked_at = null, last_error = left(p_error, 2000), updated_at = now()
     where id = p_id;
  elsif j.attempts >= j.max_attempts then
    update public.integration_jobs
       set status = 'failed', locked_at = null, last_error = left(p_error, 2000), updated_at = now()
     where id = p_id;
    for r in select m.user_id from public.memberships m
             where m.organization_id = j.organization_id and m.role = 'org_admin' and m.active loop
      insert into public.notifications (organization_id, user_id, event_type, title, body, link)
      values (j.organization_id, r.user_id, 'integration.failed',
              'Una sincronización con Google Drive falló',
              format('Trabajo %s (%s): %s', j.id, j.kind, left(p_error, 300)),
              format('/o/%s/settings/integrations', j.organization_id));
    end loop;
  else
    update public.integration_jobs
       set status = 'queued', locked_at = null, last_error = left(p_error, 2000), updated_at = now(),
           next_run_at = now() + make_interval(mins => v_delays[least(j.attempts, array_length(v_delays, 1))])
     where id = p_id;
  end if;
end $$;

-- Reintento manual desde la pantalla de integraciones
create or replace function public.retry_job(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select organization_id into v_org from public.integration_jobs where id = p_id;
  if v_org is null or not app.has_perm(v_org, 'integration.manage') then
    raise exception 'Sin permiso' using errcode = 'insufficient_privilege';
  end if;
  update public.integration_jobs
     set status = 'queued', attempts = 0, next_run_at = now(), last_error = null, updated_at = now()
   where id = p_id and status in ('failed','paused');
end $$;

-- Reanudar trabajos pausados al reconectar Drive
create or replace function app.resume_paused_jobs(p_org uuid)
returns int language sql security definer set search_path = '' as $$
  with u as (
    update public.integration_jobs set status = 'queued', next_run_at = now(), updated_at = now()
    where organization_id = p_org and status = 'paused' returning 1
  ) select count(*)::int from u;
$$;

-- ---------------------------------------------------------------------
-- Alertas diarias (pg_cron). Solo crea avisos: nunca cambia estados.
-- ---------------------------------------------------------------------
create or replace function app.daily_alerts()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; v_n int := 0;
begin
  -- Acciones vencidas
  for r in
    select a.organization_id, a.responsible_id, a.finding_id, a.description, f.code
    from public.finding_actions a join public.findings f on f.id = a.finding_id
    where a.status in ('pending','in_progress') and a.due_date < current_date
      and a.responsible_id is not null and f.deleted_at is null
  loop
    perform app.notify(r.organization_id, r.responsible_id, 'action.overdue',
      format('Acción vencida en %s', r.code), r.description,
      format('/o/%s/findings/%s', r.organization_id, r.finding_id));
    v_n := v_n + 1;
  end loop;
  -- Acciones que vencen en 3 días
  for r in
    select a.organization_id, a.responsible_id, a.finding_id, a.description, f.code
    from public.finding_actions a join public.findings f on f.id = a.finding_id
    where a.status in ('pending','in_progress') and a.due_date = current_date + 3
      and a.responsible_id is not null and f.deleted_at is null
  loop
    perform app.notify(r.organization_id, r.responsible_id, 'action.due_soon',
      format('Acción de %s vence en 3 días', r.code), r.description,
      format('/o/%s/findings/%s', r.organization_id, r.finding_id));
    v_n := v_n + 1;
  end loop;
  -- Documentos a revisar en 30 días (o vencidos), un aviso por semana
  for r in
    select d.organization_id, d.owner_id, d.id, d.code, d.title, d.next_review_on
    from public.documents d
    where d.status = 'current' and d.deleted_at is null and d.owner_id is not null
      and d.next_review_on <= current_date + 30
      and extract(isodow from current_date) = 1
  loop
    perform app.notify(r.organization_id, r.owner_id, 'document.review_due',
      format('Revisión de %s antes del %s', r.code, to_char(r.next_review_on, 'DD/MM/YYYY')), r.title,
      format('/o/%s/documents/%s', r.organization_id, r.id));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------
-- Panel de control (RLS aplicado: security invoker)
-- ---------------------------------------------------------------------
create or replace function public.dashboard_summary(p_org uuid, p_process uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with f as (
    select * from public.findings
    where organization_id = p_org and deleted_at is null
      and (p_process is null or process_id = p_process)
  ),
  a as (
    select a.* from public.finding_actions a join f on f.id = a.finding_id
  )
  select jsonb_build_object(
    'open_nonconformities', (select count(*) from f where kind = 'nonconformity' and status <> 'closed'),
    'open_observations',    (select count(*) from f where kind <> 'nonconformity' and status <> 'closed'),
    'pending_verification', (select count(*) from f where status = 'pending_verification'),
    'overdue_findings',     (select count(*) from f where status <> 'closed' and due_date < current_date),
    'pending_actions',      (select count(*) from a where status in ('pending','in_progress')),
    'overdue_actions',      (select count(*) from a where status in ('pending','in_progress') and due_date < current_date),
    'documents_review_due', (select count(*) from public.documents d
                             where d.organization_id = p_org and d.status = 'current' and d.deleted_at is null
                               and d.next_review_on <= current_date + 30
                               and (p_process is null or d.process_id = p_process)),
    'by_status', coalesce((select jsonb_object_agg(status, n) from
                   (select status, count(*) n from f group by status) s), '{}'::jsonb),
    'monthly', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'opened', o, 'closed', c) order by m) from (
                   select to_char(gs, 'YYYY-MM') m,
                     (select count(*) from f where date_trunc('month', f.detected_on) = gs) o,
                     (select count(*) from f where date_trunc('month', f.closed_at) = gs) c
                   from generate_series(date_trunc('month', current_date) - interval '11 months',
                                        date_trunc('month', current_date), interval '1 month') gs
                 ) x), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------
-- RLS y privilegios
-- ---------------------------------------------------------------------
alter table public.integration_connections  enable row level security;
alter table public.integration_secrets      enable row level security;
alter table public.integration_jobs         enable row level security;
alter table public.drive_links              enable row level security;
alter table public.notifications            enable row level security;
alter table public.notification_preferences enable row level security;

create policy connections_read on public.integration_connections for select to authenticated
  using (app.is_member(organization_id));
create policy jobs_read on public.integration_jobs for select to authenticated
  using (app.has_perm(organization_id, 'integration.manage'));
create policy drive_links_read on public.drive_links for select to authenticated
  using (app.is_member(organization_id));
create policy notifications_read on public.notifications for select to authenticated
  using (user_id = auth.uid());
create policy notifications_mark_read on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy prefs_own on public.notification_preferences for all to authenticated
  using (user_id = auth.uid() and app.is_member(organization_id))
  with check (user_id = auth.uid() and app.is_member(organization_id));

grant select on public.integration_connections, public.integration_jobs, public.drive_links to authenticated;
grant select, update (read_at) on public.notifications to authenticated;
grant select, insert, update, delete on public.notification_preferences to authenticated;
revoke all on public.integration_secrets from authenticated, anon;

revoke all on function public.retry_job(bigint) from public, anon;
grant execute on function public.retry_job(bigint) to authenticated;
revoke all on function public.dashboard_summary(uuid, uuid) from public, anon;
grant execute on function public.dashboard_summary(uuid, uuid) to authenticated;
grant execute on function app.claim_jobs(int), app.complete_job(bigint),
  app.fail_job(bigint, text, boolean), app.resume_paused_jobs(uuid), app.daily_alerts() to service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Estado final de privilegios del esquema app: nada ejecutable por
-- defecto; solo las funciones que usan las políticas y el worker.
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.has_perm(uuid, text) to authenticated, service_role;
grant execute on function app.claim_jobs(int), app.complete_job(bigint),
  app.fail_job(bigint, text, boolean), app.resume_paused_jobs(uuid), app.daily_alerts() to service_role;

-- Envoltorios para el worker (la API de Supabase expone solo `public`).
-- Ejecutables únicamente con la clave de servicio.
create or replace function public.worker_claim_jobs(p_limit int default 10)
returns setof public.integration_jobs language sql security definer set search_path = '' as $$
  select * from app.claim_jobs(p_limit);
$$;
create or replace function public.worker_complete_job(p_id bigint)
returns void language sql security definer set search_path = '' as $$
  select app.complete_job(p_id);
$$;
create or replace function public.worker_fail_job(p_id bigint, p_error text, p_pause boolean default false)
returns void language sql security definer set search_path = '' as $$
  select app.fail_job(p_id, p_error, p_pause);
$$;
create or replace function public.worker_resume_paused_jobs(p_org uuid)
returns int language sql security definer set search_path = '' as $$
  select app.resume_paused_jobs(p_org);
$$;
revoke all on function public.worker_claim_jobs(int), public.worker_complete_job(bigint),
  public.worker_fail_job(bigint, text, boolean), public.worker_resume_paused_jobs(uuid)
  from public, anon, authenticated;
grant execute on function public.worker_claim_jobs(int), public.worker_complete_job(bigint),
  public.worker_fail_job(bigint, text, boolean), public.worker_resume_paused_jobs(uuid) to service_role;
