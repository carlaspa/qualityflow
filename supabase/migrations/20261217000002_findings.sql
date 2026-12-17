-- =====================================================================
-- QUALITYFLOW · 0002 · Hallazgos, acciones, causa raíz y eficacia
-- Reglas de calidad aplicadas por la base de datos:
--  · Solo transiciones de estado previstas.
--  · Una NC solo se cierra con una verificación de eficacia "eficaz",
--    registrada por una persona con permiso. Ningún proceso automático
--    (sin usuario autenticado) puede cambiar el estado.
--  · Una verificación "no eficaz" reabre el hallazgo.
-- =====================================================================

create type public.finding_kind as enum ('nonconformity','observation','improvement');
create type public.finding_severity as enum ('major','minor');
create type public.finding_status as enum (
  'open','in_analysis','action_defined','in_implementation',
  'pending_verification','closed','reopened'
);
create type public.finding_source as enum (
  'internal_audit','external_audit','customer_complaint','process_monitoring',
  'management_review','supplier','other'
);
create type public.action_kind as enum ('correction','corrective','improvement');
create type public.action_status as enum ('pending','in_progress','implemented','cancelled');
create type public.rca_method as enum ('five_whys','ishikawa','other');
create type public.effectiveness_result as enum ('effective','not_effective');

-- ---------------------------------------------------------------------
-- Hallazgos
-- ---------------------------------------------------------------------
create table public.findings (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations(id) on delete cascade,
  code                text not null,
  kind                public.finding_kind not null,
  severity            public.finding_severity,
  status              public.finding_status not null default 'open',
  title               text not null check (length(trim(title)) > 0),
  description         text not null check (length(trim(description)) > 0),
  objective_evidence  text,
  source              public.finding_source not null,
  process_id          uuid,
  requirement_id      uuid,
  detected_on         date not null default current_date,
  detected_by         uuid references auth.users(id),
  responsible_id      uuid references auth.users(id),
  due_date            date,
  closed_at           timestamptz,
  closed_by           uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  created_by          uuid default auth.uid() references auth.users(id),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  unique (organization_id, code),
  unique (id, organization_id),
  -- Una no conformidad debe clasificarse como mayor o menor.
  check (kind <> 'nonconformity' or severity is not null),
  -- Integridad entre clientes: proceso y requisito de la misma organización.
  foreign key (process_id, organization_id) references public.processes(id, organization_id),
  foreign key (requirement_id, organization_id) references public.requirement_refs(id, organization_id)
);
create index findings_org_status_idx on public.findings(organization_id, status) where deleted_at is null;
create index findings_responsible_idx on public.findings(responsible_id) where deleted_at is null;

create table public.finding_transitions (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null,
  finding_id       uuid not null references public.findings(id) on delete cascade,
  from_status      public.finding_status,
  to_status        public.finding_status not null,
  reason           text,
  actor_id         uuid,
  occurred_at      timestamptz not null default now()
);
create index finding_transitions_finding_idx on public.finding_transitions(finding_id, occurred_at);

create table public.finding_actions (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null,
  finding_id            uuid not null,
  kind                  public.action_kind not null,
  description           text not null check (length(trim(description)) > 0),
  responsible_id        uuid references auth.users(id),
  due_date              date,
  status                public.action_status not null default 'pending',
  implemented_at        date,
  implementation_notes  text,
  created_at            timestamptz not null default now(),
  created_by            uuid default auth.uid() references auth.users(id),
  updated_at            timestamptz not null default now(),
  foreign key (finding_id, organization_id) references public.findings(id, organization_id) on delete cascade,
  -- No se puede declarar implementada sin fecha y sin describir qué se hizo.
  check (status <> 'implemented' or (implemented_at is not null and length(trim(coalesce(implementation_notes,''))) > 0))
);
create index finding_actions_finding_idx on public.finding_actions(finding_id);
create index finding_actions_due_idx on public.finding_actions(organization_id, due_date) where status in ('pending','in_progress');

create table public.root_cause_analyses (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  finding_id       uuid not null unique,
  method           public.rca_method not null,
  -- five_whys: {"whys": ["...", "..."]}
  -- ishikawa:  {"categories": {"method": [...], "manpower": [...], ...}}
  data             jsonb not null default '{}'::jsonb,
  root_cause       text,
  analyzed_by      uuid default auth.uid() references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  foreign key (finding_id, organization_id) references public.findings(id, organization_id) on delete cascade
);

create table public.effectiveness_checks (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  finding_id       uuid not null,
  verified_by      uuid not null default auth.uid() references auth.users(id),
  verified_at      timestamptz not null default now(),
  method           text not null check (length(trim(method)) > 0),
  result           public.effectiveness_result not null,
  evidence         text not null check (length(trim(evidence)) > 0),
  foreign key (finding_id, organization_id) references public.findings(id, organization_id) on delete cascade
);
create index effectiveness_checks_finding_idx on public.effectiveness_checks(finding_id, verified_at desc);

-- ---------------------------------------------------------------------
-- Alta de hallazgo: código automático, estado inicial forzado
-- ---------------------------------------------------------------------
create or replace function app.findings_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.status := 'open';
  new.closed_at := null;
  new.closed_by := null;
  new.created_by := auth.uid();
  new.detected_by := coalesce(new.detected_by, auth.uid());
  new.code := app.next_code(new.organization_id,
    case new.kind when 'nonconformity' then 'NC' when 'observation' then 'OBS' else 'OM' end);
  perform app.assert_member(new.organization_id, new.responsible_id);
  return new;
end $$;

create trigger findings_before_insert before insert on public.findings
  for each row execute function app.findings_before_insert();

create or replace function app.findings_after_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.finding_transitions (organization_id, finding_id, from_status, to_status, reason, actor_id)
  values (new.organization_id, new.id, null, 'open', 'Registro inicial', auth.uid());
  return null;
end $$;

create trigger findings_after_insert after insert on public.findings
  for each row execute function app.findings_after_insert();

-- ---------------------------------------------------------------------
-- Máquina de estados
-- ---------------------------------------------------------------------
create or replace function app.finding_transition_allowed(
  p_kind public.finding_kind, p_from public.finding_status, p_to public.finding_status
) returns boolean language sql immutable set search_path = '' as $$
  select case
    when p_kind = 'nonconformity' then (p_from, p_to) in (
      ('open','in_analysis'),
      ('in_analysis','action_defined'),
      ('action_defined','in_implementation'), ('action_defined','in_analysis'),
      ('in_implementation','pending_verification'), ('in_implementation','action_defined'),
      ('pending_verification','closed'), ('pending_verification','reopened'),
      ('pending_verification','in_implementation'),
      ('closed','reopened'),
      ('reopened','in_analysis')
    )
    -- Observaciones y oportunidades de mejora: tratamiento más simple,
    -- pero el cierre sigue siendo una decisión humana con motivo.
    else (p_from, p_to) in (
      ('open','in_analysis'), ('open','closed'),
      ('in_analysis','action_defined'), ('in_analysis','closed'),
      ('action_defined','in_implementation'), ('action_defined','closed'),
      ('in_implementation','closed'),
      ('closed','reopened'), ('reopened','in_analysis'), ('reopened','closed')
    )
  end;
$$;

create or replace function app.findings_before_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := nullif(trim(current_setting('app.transition_reason', true)), '');
  v_by_verification boolean := coalesce(current_setting('app.reopen_by_verification', true), '') = 'on';
  v_last public.effectiveness_result;
begin
  -- Campos inmutables
  if new.organization_id <> old.organization_id or new.code <> old.code or new.kind <> old.kind then
    raise exception 'La organización, el código y el tipo de un hallazgo no se pueden modificar';
  end if;
  if new.responsible_id is distinct from old.responsible_id then
    perform app.assert_member(new.organization_id, new.responsible_id);
  end if;

  if new.status = old.status then
    if old.status = 'closed' then
      raise exception 'Un hallazgo cerrado no se modifica; primero hay que reabrirlo'
        using errcode = 'check_violation';
    end if;
    new.closed_at := old.closed_at;
    new.closed_by := old.closed_by;
    new.updated_at := now();
    return new;
  end if;

  -- 1. Siempre una persona
  if v_uid is null then
    raise exception 'Un cambio de estado requiere un usuario autenticado; los procesos automáticos no pueden cambiar estados'
      using errcode = 'insufficient_privilege';
  end if;

  -- 2. Transición prevista
  if not app.finding_transition_allowed(old.kind, old.status, new.status) then
    raise exception 'Transición no permitida: % → %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  -- 3. Permisos según destino
  if new.status = 'closed' then
    if not app.has_perm(new.organization_id, 'finding.close') then
      raise exception 'No tiene permiso para cerrar hallazgos' using errcode = 'insufficient_privilege';
    end if;
  elsif new.status = 'reopened' then
    if not (app.has_perm(new.organization_id, 'finding.reopen') or v_by_verification) then
      raise exception 'No tiene permiso para reabrir hallazgos' using errcode = 'insufficient_privilege';
    end if;
  elsif not (app.has_perm(new.organization_id, 'finding.transition') or old.responsible_id = v_uid) then
    raise exception 'No tiene permiso para cambiar el estado de este hallazgo' using errcode = 'insufficient_privilege';
  end if;

  -- 4. Requisitos de cada paso (no conformidades)
  if old.kind = 'nonconformity' then
    if new.status = 'action_defined' then
      if not exists (select 1 from public.root_cause_analyses r
                     where r.finding_id = new.id and length(trim(coalesce(r.root_cause,''))) > 0) then
        raise exception 'Antes de definir acciones hay que registrar el análisis de causa con la causa raíz'
          using errcode = 'check_violation';
      end if;
      if not exists (select 1 from public.finding_actions a
                     where a.finding_id = new.id and a.kind = 'corrective' and a.status <> 'cancelled') then
        raise exception 'Hay que definir al menos una acción correctiva'
          using errcode = 'check_violation';
      end if;
    elsif new.status = 'pending_verification' then
      if exists (select 1 from public.finding_actions a
                 where a.finding_id = new.id and a.kind = 'corrective' and a.status in ('pending','in_progress')) then
        raise exception 'Hay acciones correctivas sin implementar' using errcode = 'check_violation';
      end if;
      if not exists (select 1 from public.finding_actions a
                     where a.finding_id = new.id and a.kind = 'corrective' and a.status = 'implemented') then
        raise exception 'No hay acciones correctivas implementadas para verificar' using errcode = 'check_violation';
      end if;
    elsif new.status = 'closed' then
      select e.result into v_last
      from public.effectiveness_checks e
      where e.finding_id = new.id
      order by e.verified_at desc, e.id desc limit 1;
      if v_last is distinct from 'effective' then
        raise exception 'Una no conformidad solo se cierra con una verificación de eficacia con resultado "eficaz"'
          using errcode = 'check_violation';
      end if;
      if exists (select 1 from public.finding_actions a
                 where a.finding_id = new.id and a.kind = 'corrective' and a.status in ('pending','in_progress')) then
        raise exception 'Hay acciones correctivas sin implementar' using errcode = 'check_violation';
      end if;
    end if;
  end if;

  -- 5. Motivo obligatorio para cerrar y reabrir
  if new.status in ('closed','reopened') and v_reason is null then
    raise exception 'Cerrar o reabrir requiere indicar el motivo' using errcode = 'check_violation';
  end if;

  if new.status = 'closed' then
    new.closed_at := now();
    new.closed_by := v_uid;
  else
    new.closed_at := null;
    new.closed_by := null;
  end if;
  new.updated_at := now();

  insert into public.finding_transitions (organization_id, finding_id, from_status, to_status, reason, actor_id)
  values (new.organization_id, new.id, old.status, new.status, v_reason, v_uid);
  return new;
end $$;

create trigger findings_before_update before update on public.findings
  for each row execute function app.findings_before_update();
create trigger findings_audit after insert or update or delete on public.findings
  for each row execute function app.audit_trigger();

-- RPC para cambiar estado con motivo (la regla real está en el disparador)
create or replace function public.transition_finding(
  p_finding uuid, p_to public.finding_status, p_reason text default null
) returns public.findings language plpgsql security invoker set search_path = '' as $$
declare v_row public.findings;
begin
  perform set_config('app.transition_reason', coalesce(p_reason, ''), true);
  update public.findings set status = p_to where id = p_finding returning * into v_row;
  if v_row.id is null then
    raise exception 'Hallazgo inexistente o sin acceso' using errcode = 'no_data_found';
  end if;
  perform set_config('app.transition_reason', '', true);
  return v_row;
end $$;

-- ---------------------------------------------------------------------
-- Acciones: responsable de la organización; las acciones nunca cambian
-- el estado del hallazgo por sí solas.
-- ---------------------------------------------------------------------
create or replace function app.finding_actions_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_member(new.organization_id, new.responsible_id);
  if tg_op = 'UPDATE' then
    if new.finding_id <> old.finding_id or new.organization_id <> old.organization_id then
      raise exception 'Una acción no se puede mover a otro hallazgo';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;

create trigger finding_actions_check before insert or update on public.finding_actions
  for each row execute function app.finding_actions_check();
create trigger finding_actions_audit after insert or update or delete on public.finding_actions
  for each row execute function app.audit_trigger();

create trigger rca_touch before update on public.root_cause_analyses
  for each row execute function app.touch_updated_at();
create trigger rca_audit after insert or update or delete on public.root_cause_analyses
  for each row execute function app.audit_trigger();

-- ---------------------------------------------------------------------
-- Verificación de eficacia
-- ---------------------------------------------------------------------
create or replace function app.effectiveness_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status public.finding_status; v_kind public.finding_kind;
begin
  if auth.uid() is null then
    raise exception 'La verificación de eficacia la registra una persona' using errcode = 'insufficient_privilege';
  end if;
  new.verified_by := auth.uid();       -- nadie firma por otro
  new.verified_at := now();
  select status, kind into v_status, v_kind from public.findings where id = new.finding_id;
  if v_kind <> 'nonconformity' then
    raise exception 'La verificación de eficacia aplica a no conformidades';
  end if;
  if v_status <> 'pending_verification' then
    raise exception 'Solo se verifica la eficacia de hallazgos pendientes de verificación'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create or replace function app.effectiveness_after_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.result = 'not_effective' then
    perform set_config('app.reopen_by_verification', 'on', true);
    perform set_config('app.transition_reason', 'Verificación de eficacia: no eficaz', true);
    update public.findings set status = 'reopened' where id = new.finding_id;
    perform set_config('app.reopen_by_verification', '', true);
    perform set_config('app.transition_reason', '', true);
  end if;
  return null;
end $$;

create trigger effectiveness_before_insert before insert on public.effectiveness_checks
  for each row execute function app.effectiveness_before_insert();
create trigger effectiveness_after_insert after insert on public.effectiveness_checks
  for each row execute function app.effectiveness_after_insert();
create trigger effectiveness_audit after insert or update or delete on public.effectiveness_checks
  for each row execute function app.audit_trigger();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.findings             enable row level security;
alter table public.finding_transitions  enable row level security;
alter table public.finding_actions      enable row level security;
alter table public.root_cause_analyses  enable row level security;
alter table public.effectiveness_checks enable row level security;

create policy findings_read on public.findings for select to authenticated
  using (app.is_member(organization_id) and deleted_at is null);
create policy findings_insert on public.findings for insert to authenticated
  with check (app.has_perm(organization_id, 'finding.create'));
create policy findings_update on public.findings for update to authenticated
  using (
    app.has_perm(organization_id, 'finding.edit')
    or app.has_perm(organization_id, 'finding.close')
    or responsible_id = auth.uid()
  )
  with check (app.is_member(organization_id));
-- Sin política DELETE: los hallazgos no se borran (se usa deleted_at).

create policy transitions_read on public.finding_transitions for select to authenticated
  using (app.is_member(organization_id));

create policy actions_read on public.finding_actions for select to authenticated
  using (app.is_member(organization_id));
create policy actions_insert on public.finding_actions for insert to authenticated
  with check (app.has_perm(organization_id, 'action.manage'));
create policy actions_update on public.finding_actions for update to authenticated
  using (app.has_perm(organization_id, 'action.manage') or responsible_id = auth.uid())
  with check (app.is_member(organization_id));

create policy rca_read on public.root_cause_analyses for select to authenticated
  using (app.is_member(organization_id));
create policy rca_write on public.root_cause_analyses for insert to authenticated
  with check (app.has_perm(organization_id, 'analysis.manage'));
create policy rca_update on public.root_cause_analyses for update to authenticated
  using (app.has_perm(organization_id, 'analysis.manage'))
  with check (app.has_perm(organization_id, 'analysis.manage'));

create policy effectiveness_read on public.effectiveness_checks for select to authenticated
  using (app.is_member(organization_id));
create policy effectiveness_insert on public.effectiveness_checks for insert to authenticated
  with check (app.has_perm(organization_id, 'verification.create'));
-- Sin UPDATE ni DELETE: una verificación registrada no se reescribe.

grant select, insert, update on public.findings, public.finding_actions, public.root_cause_analyses to authenticated;
grant select, insert on public.effectiveness_checks to authenticated;
grant select on public.finding_transitions to authenticated;
revoke all on function public.transition_finding(uuid, public.finding_status, text) from public, anon;
grant execute on function public.transition_finding(uuid, public.finding_status, text) to authenticated;
