-- =====================================================================
-- QUALITYFLOW · 0001 · Núcleo multiempresa
-- Cuentas, organizaciones, membresías, permisos, planes, códigos,
-- registro de auditoría e invitaciones.
-- Convención: las funciones SECURITY DEFINER viven en el esquema `app`
-- y usan search_path vacío (todas las referencias van calificadas).
-- =====================================================================

create schema if not exists app;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.app_role as enum (
  'org_admin',        -- Administrador de empresa
  'quality_manager',  -- Responsable de calidad
  'auditor',          -- Auditor
  'process_owner',    -- Responsable de proceso
  'viewer'            -- Usuario de consulta
);

-- ---------------------------------------------------------------------
-- Planes comerciales (límites configurables)
-- ---------------------------------------------------------------------
create table public.plans (
  code        text primary key,
  name        text not null,
  limits      jsonb not null default '{}'::jsonb,
  features    jsonb not null default '{}'::jsonb,
  active      boolean not null default true
);

insert into public.plans (code, name, limits, features) values
  ('starter',      'Inicial',      '{"max_orgs":1,  "max_users":5,  "storage_mb":2048,  "max_audits_year":10}',  '{"drive":false,"ai":false}'),
  ('professional', 'Profesional',  '{"max_orgs":1,  "max_users":15, "storage_mb":10240, "max_audits_year":50}',  '{"drive":true, "ai":true}'),
  ('enterprise',   'Empresarial',  '{"max_orgs":3,  "max_users":50, "storage_mb":51200, "max_audits_year":200}', '{"drive":true, "ai":true, "mfa_required":true}'),
  ('consultancy',  'Consultora',   '{"max_orgs":15, "max_users":60, "storage_mb":51200, "max_audits_year":200}', '{"drive":true, "ai":true, "portfolio":true}');

-- ---------------------------------------------------------------------
-- Cuentas (quien paga) y organizaciones (espacio de cada empresa)
-- ---------------------------------------------------------------------
create table public.accounts (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  kind        text not null default 'company' check (kind in ('company','consultancy')),
  plan_code   text not null default 'starter' references public.plans(code),
  owner_id    uuid not null references auth.users(id),
  created_at  timestamptz not null default now()
);

create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.accounts(id) on delete restrict,
  name        text not null check (length(trim(name)) > 0),
  slug        text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  locale      text not null default 'es' check (locale in ('es','en','pt')),
  settings    jsonb not null default '{"require_approval_segregation": false}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  email       text,
  locale      text not null default 'es' check (locale in ('es','en','pt')),
  created_at  timestamptz not null default now()
);

create table public.memberships (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  role             public.app_role not null,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index memberships_user_idx on public.memberships(user_id) where active;

create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

-- ---------------------------------------------------------------------
-- Permisos atómicos por rol
-- ---------------------------------------------------------------------
create table public.role_permissions (
  role        public.app_role not null,
  permission  text not null,
  primary key (role, permission)
);

insert into public.role_permissions (role, permission)
select 'org_admin'::public.app_role, p from unnest(array[
  'org.manage','member.manage','process.manage','requirement.manage',
  'finding.create','finding.edit','finding.transition','finding.close','finding.reopen',
  'action.manage','analysis.manage','verification.create',
  'document.create','document.edit','document.approve',
  'audit_log.read','integration.manage']) p
union all
select 'quality_manager', p from unnest(array[
  'process.manage','requirement.manage',
  'finding.create','finding.edit','finding.transition','finding.close','finding.reopen',
  'action.manage','analysis.manage','verification.create',
  'document.create','document.edit','document.approve',
  'audit_log.read']) p
union all
select 'auditor', p from unnest(array[
  'finding.create','finding.edit','finding.transition','verification.create']) p
union all
select 'process_owner', p from unnest(array[
  'analysis.manage','document.create','document.edit']) p;
-- 'viewer' no tiene permisos de escritura: solo lectura vía membresía.

-- ---------------------------------------------------------------------
-- Funciones de acceso (usadas por todas las políticas RLS)
-- ---------------------------------------------------------------------
create or replace function app.is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.organization_id = p_org and m.user_id = auth.uid() and m.active
  );
$$;

create or replace function app.has_perm(p_org uuid, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role = m.role
    where m.organization_id = p_org and m.user_id = auth.uid()
      and m.active and rp.permission = p_perm
  );
$$;

create or replace function app.assert_member(p_org uuid, p_user uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is not null and not exists (
    select 1 from public.memberships m
    where m.organization_id = p_org and m.user_id = p_user and m.active
  ) then
    raise exception 'El usuario asignado no pertenece a la organización'
      using errcode = 'check_violation';
  end if;
end $$;

create or replace function app.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create trigger organizations_touch before update on public.organizations
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------
-- Códigos correlativos por organización, prefijo y año (NC-2026-001)
-- La fila del contador se bloquea en el UPSERT: sin huecos ni duplicados
-- aunque dos usuarios registren a la vez.
-- ---------------------------------------------------------------------
create table public.code_counters (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  prefix          text not null,
  year            int  not null,
  last_value      int  not null,
  primary key (organization_id, prefix, year)
);

create or replace function app.next_code(p_org uuid, p_prefix text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_year int := extract(year from now() at time zone 'America/Argentina/Buenos_Aires')::int;
  v_val  int;
begin
  insert into public.code_counters as c (organization_id, prefix, year, last_value)
  values (p_org, p_prefix, v_year, 1)
  on conflict (organization_id, prefix, year)
  do update set last_value = c.last_value + 1
  returning c.last_value into v_val;
  return format('%s-%s-%s', p_prefix, v_year, lpad(v_val::text, 3, '0'));
end $$;

-- ---------------------------------------------------------------------
-- Registro de auditoría (solo inserción)
-- ---------------------------------------------------------------------
create table public.audit_log (
  id               bigint generated always as identity primary key,
  organization_id  uuid,
  table_name       text not null,
  record_id        uuid,
  action           text not null check (action in ('INSERT','UPDATE','DELETE')),
  actor_id         uuid,
  changes          jsonb not null default '{}'::jsonb,
  occurred_at      timestamptz not null default now()
);
create index audit_log_org_idx on public.audit_log(organization_id, occurred_at desc);
create index audit_log_record_idx on public.audit_log(record_id);

create or replace function app.audit_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_org uuid;
  v_changes jsonb;
begin
  v_org := coalesce(
    (v_row->>'organization_id')::uuid,
    case when tg_table_name = 'organizations' then (v_row->>'id')::uuid end
  );
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(n.key, jsonb_build_object('old', o.value, 'new', n.value)), '{}'::jsonb)
      into v_changes
    from jsonb_each(v_new) n
    join jsonb_each(v_old) o using (key)
    where n.value is distinct from o.value and n.key not in ('updated_at');
    if v_changes = '{}'::jsonb then return new; end if;
  elsif tg_op = 'INSERT' then
    v_changes := v_new;
  else
    v_changes := v_old;
  end if;

  insert into public.audit_log (organization_id, table_name, record_id, action, actor_id, changes)
  values (v_org, tg_table_name, (v_row->>'id')::uuid, tg_op, auth.uid(), v_changes);
  return coalesce(new, old);
end $$;

create trigger organizations_audit after insert or update or delete on public.organizations
  for each row execute function app.audit_trigger();
create trigger memberships_audit after insert or update or delete on public.memberships
  for each row execute function app.audit_trigger();

-- ---------------------------------------------------------------------
-- Límite de usuarios por plan
-- ---------------------------------------------------------------------
create or replace function app.enforce_user_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_account uuid;
  v_limit int;
  v_count int;
begin
  if not new.active then return new; end if;
  select o.account_id, (p.limits->>'max_users')::int
    into v_account, v_limit
  from public.organizations o
  join public.accounts a on a.id = o.account_id
  join public.plans p on p.code = a.plan_code
  where o.id = new.organization_id;

  select count(distinct m.user_id) into v_count
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where o.account_id = v_account and m.active and m.user_id <> new.user_id;

  if v_limit is not null and v_count >= v_limit then
    raise exception 'El plan contratado permite hasta % usuarios', v_limit
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger memberships_user_limit before insert or update of active on public.memberships
  for each row execute function app.enforce_user_limit();

-- ---------------------------------------------------------------------
-- Invitaciones
-- ---------------------------------------------------------------------
create table public.invitations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  email            text not null check (email = lower(email) and email like '%@%'),
  role             public.app_role not null,
  invited_by       uuid not null default auth.uid() references auth.users(id),
  expires_at       timestamptz not null default now() + interval '14 days',
  accepted_at      timestamptz,
  created_at       timestamptz not null default now()
);
create unique index invitations_pending_uniq on public.invitations(organization_id, email)
  where accepted_at is null;

-- ---------------------------------------------------------------------
-- Catálogo de requisitos de referencia (sin texto de la norma)
-- ---------------------------------------------------------------------
create table public.requirement_refs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  standard         text not null default 'ISO 9001:2015',
  clause           text not null,
  title            text not null,
  description      text,           -- texto propio de la organización
  unique (organization_id, standard, clause),
  unique (id, organization_id)
);

create or replace function app.seed_requirements(p_org uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.requirement_refs (organization_id, clause, title)
  select p_org, c, t from (values
    ('4.1','Contexto de la organización'), ('4.2','Partes interesadas'),
    ('4.3','Alcance del SGC'), ('4.4','SGC y sus procesos'),
    ('5.1','Liderazgo y compromiso'), ('5.2','Política de la calidad'),
    ('5.3','Roles, responsabilidades y autoridades'),
    ('6.1','Riesgos y oportunidades'), ('6.2','Objetivos de la calidad'),
    ('6.3','Planificación de los cambios'),
    ('7.1','Recursos'), ('7.2','Competencia'), ('7.3','Toma de conciencia'),
    ('7.4','Comunicación'), ('7.5','Información documentada'),
    ('8.1','Planificación y control operacional'),
    ('8.2','Requisitos de productos y servicios'), ('8.3','Diseño y desarrollo'),
    ('8.4','Procesos, productos y servicios externos'),
    ('8.5','Producción y prestación del servicio'),
    ('8.6','Liberación de productos y servicios'), ('8.7','Salidas no conformes'),
    ('9.1','Seguimiento, medición, análisis y evaluación'),
    ('9.2','Auditoría interna'), ('9.3','Revisión por la dirección'),
    ('10.1','Mejora: generalidades'), ('10.2','No conformidad y acción correctiva'),
    ('10.3','Mejora continua')
  ) v(c, t)
  on conflict do nothing;
$$;

-- ---------------------------------------------------------------------
-- Procesos
-- ---------------------------------------------------------------------
create table public.processes (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  code             text not null,
  name             text not null,
  kind             text not null default 'operational'
                   check (kind in ('strategic','operational','support')),
  owner_id         uuid references auth.users(id),
  description      text,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (organization_id, code),
  unique (id, organization_id)
);

create or replace function app.processes_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_member(new.organization_id, new.owner_id);
  return new;
end $$;

create trigger processes_check before insert or update on public.processes
  for each row execute function app.processes_check();
create trigger processes_touch before update on public.processes
  for each row execute function app.touch_updated_at();
create trigger processes_audit after insert or update or delete on public.processes
  for each row execute function app.audit_trigger();

-- ---------------------------------------------------------------------
-- Alta de cuenta y organizaciones (RPC)
-- ---------------------------------------------------------------------
create or replace function public.create_account_with_org(
  p_account_name text, p_kind text, p_org_name text, p_org_slug text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_account uuid;
  v_org uuid;
begin
  if v_uid is null then raise exception 'Se requiere un usuario autenticado'; end if;

  insert into public.accounts (name, kind, plan_code, owner_id)
  values (p_account_name, coalesce(p_kind, 'company'),
          case when p_kind = 'consultancy' then 'consultancy' else 'starter' end, v_uid)
  returning id into v_account;

  insert into public.organizations (account_id, name, slug)
  values (v_account, p_org_name, p_org_slug) returning id into v_org;

  insert into public.memberships (organization_id, user_id, role)
  values (v_org, v_uid, 'org_admin');

  perform app.seed_requirements(v_org);
  return v_org;
end $$;

create or replace function public.create_organization(
  p_account uuid, p_name text, p_slug text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_limit int;
  v_count int;
  v_org uuid;
begin
  if not exists (select 1 from public.accounts where id = p_account and owner_id = v_uid) then
    raise exception 'Solo el titular de la cuenta puede crear organizaciones'
      using errcode = 'insufficient_privilege';
  end if;

  select (p.limits->>'max_orgs')::int into v_limit
  from public.accounts a join public.plans p on p.code = a.plan_code where a.id = p_account;
  select count(*) into v_count from public.organizations
  where account_id = p_account and deleted_at is null;
  if v_count >= v_limit then
    raise exception 'El plan contratado permite hasta % organizaciones', v_limit
      using errcode = 'check_violation';
  end if;

  insert into public.organizations (account_id, name, slug)
  values (p_account, p_name, p_slug) returning id into v_org;
  insert into public.memberships (organization_id, user_id, role)
  values (v_org, v_uid, 'org_admin');
  perform app.seed_requirements(v_org);
  return v_org;
end $$;

-- Acepta las invitaciones pendientes dirigidas al correo del usuario.
create or replace function public.accept_pending_invitations()
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_n int := 0;
  r record;
begin
  select lower(email) into v_email from auth.users where id = v_uid;
  if v_email is null then return 0; end if;
  for r in
    select * from public.invitations
    where email = v_email and accepted_at is null and expires_at > now()
    for update
  loop
    insert into public.memberships (organization_id, user_id, role)
    values (r.organization_id, v_uid, r.role)
    on conflict (organization_id, user_id) do update set active = true, role = excluded.role;
    update public.invitations set accepted_at = now() where id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Perfil automático al crear un usuario en Auth.
create or replace function app.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, lower(new.email), coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.plans            enable row level security;
alter table public.accounts         enable row level security;
alter table public.organizations    enable row level security;
alter table public.profiles         enable row level security;
alter table public.memberships      enable row level security;
alter table public.platform_admins  enable row level security;
alter table public.role_permissions enable row level security;
alter table public.code_counters    enable row level security;
alter table public.audit_log        enable row level security;
alter table public.invitations      enable row level security;
alter table public.requirement_refs enable row level security;
alter table public.processes        enable row level security;

create policy plans_read on public.plans for select to authenticated using (active);
create policy role_permissions_read on public.role_permissions for select to authenticated using (true);

create policy accounts_read on public.accounts for select to authenticated using (
  owner_id = auth.uid()
  or exists (select 1 from public.organizations o where o.account_id = accounts.id and app.is_member(o.id))
);
create policy accounts_update on public.accounts for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy organizations_read on public.organizations for select to authenticated
  using (app.is_member(id) and deleted_at is null);
create policy organizations_update on public.organizations for update to authenticated
  using (app.has_perm(id, 'org.manage')) with check (app.has_perm(id, 'org.manage'));

create policy profiles_read on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.memberships mine
    join public.memberships theirs on theirs.organization_id = mine.organization_id
    where mine.user_id = auth.uid() and mine.active and theirs.user_id = profiles.id
  )
);
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy memberships_read on public.memberships for select to authenticated
  using (app.is_member(organization_id));
create policy memberships_insert on public.memberships for insert to authenticated
  with check (app.has_perm(organization_id, 'member.manage'));
create policy memberships_update on public.memberships for update to authenticated
  using (app.has_perm(organization_id, 'member.manage'))
  with check (app.has_perm(organization_id, 'member.manage'));
create policy memberships_delete on public.memberships for delete to authenticated
  using (app.has_perm(organization_id, 'member.manage'));

create policy audit_log_read on public.audit_log for select to authenticated
  using (app.has_perm(organization_id, 'audit_log.read'));

create policy invitations_read on public.invitations for select to authenticated
  using (app.has_perm(organization_id, 'member.manage'));
create policy invitations_write on public.invitations for insert to authenticated
  with check (app.has_perm(organization_id, 'member.manage'));
create policy invitations_delete on public.invitations for delete to authenticated
  using (app.has_perm(organization_id, 'member.manage'));

create policy requirements_read on public.requirement_refs for select to authenticated
  using (app.is_member(organization_id));
create policy requirements_write on public.requirement_refs for all to authenticated
  using (app.has_perm(organization_id, 'requirement.manage'))
  with check (app.has_perm(organization_id, 'requirement.manage'));

create policy processes_read on public.processes for select to authenticated
  using (app.is_member(organization_id) and deleted_at is null);
create policy processes_write on public.processes for all to authenticated
  using (app.has_perm(organization_id, 'process.manage'))
  with check (app.has_perm(organization_id, 'process.manage'));

-- code_counters y platform_admins: sin políticas => inaccesibles para usuarios.

-- ---------------------------------------------------------------------
-- Privilegios
-- ---------------------------------------------------------------------
grant usage on schema app to authenticated, service_role;
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.has_perm(uuid, text) to authenticated, service_role;
revoke all on function public.create_account_with_org(text, text, text, text) from public, anon;
revoke all on function public.create_organization(uuid, text, text) from public, anon;
revoke all on function public.accept_pending_invitations() from public, anon;
grant execute on function public.create_account_with_org(text, text, text, text) to authenticated;
grant execute on function public.create_organization(uuid, text, text) to authenticated;
grant execute on function public.accept_pending_invitations() to authenticated;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.audit_log from authenticated;
revoke all on all tables in schema public from anon;
