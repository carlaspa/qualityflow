-- =====================================================================
-- QUALITYFLOW · 0003 · Gestión documental y adjuntos
-- · Una sola versión vigente por documento (índice único parcial).
-- · Aprobar una versión nueva vuelve obsoleta la anterior, con fecha.
-- · Segregación elaboración/aprobación configurable por organización
--   (buena práctica; ISO 9001 no la exige expresamente).
-- =====================================================================

create type public.document_type as enum (
  'manual','policy','procedure','instruction','form','record','matrix','external'
);
create type public.document_status as enum ('draft','in_review','current','obsolete');
create type public.version_status as enum ('draft','in_review','approved','obsolete');

create table public.documents (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id) on delete cascade,
  code                   text not null,
  title                  text not null check (length(trim(title)) > 0),
  doc_type               public.document_type not null,
  process_id             uuid,
  owner_id               uuid references auth.users(id),
  approver_id            uuid references auth.users(id),
  review_interval_months int not null default 12 check (review_interval_months between 1 and 60),
  next_review_on         date,
  status                 public.document_status not null default 'draft',
  current_version_id     uuid,
  created_at             timestamptz not null default now(),
  created_by             uuid default auth.uid() references auth.users(id),
  updated_at             timestamptz not null default now(),
  deleted_at             timestamptz,
  unique (organization_id, code),
  unique (id, organization_id),
  foreign key (process_id, organization_id) references public.processes(id, organization_id)
);
create index documents_review_idx on public.documents(organization_id, next_review_on) where status = 'current';

create table public.document_versions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  document_id      uuid not null,
  version_label    text not null,
  status           public.version_status not null default 'draft',
  change_summary   text not null check (length(trim(change_summary)) > 0),
  attachment_id    uuid,
  prepared_by      uuid default auth.uid() references auth.users(id),
  reviewed_by      uuid references auth.users(id),
  reviewed_at      timestamptz,
  approved_by      uuid references auth.users(id),
  approved_at      timestamptz,
  effective_on     date,
  obsoleted_at     timestamptz,
  created_at       timestamptz not null default now(),
  unique (document_id, version_label),
  foreign key (document_id, organization_id) references public.documents(id, organization_id) on delete cascade
);
create unique index document_versions_one_approved on public.document_versions(document_id)
  where status = 'approved';

-- ---------------------------------------------------------------------
-- Adjuntos (archivo en Supabase Storage, ruta <org>/<entidad>/<id>/<archivo>)
-- ---------------------------------------------------------------------
create table public.attachments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  entity_type      text not null check (entity_type in
                     ('finding','finding_action','effectiveness_check','root_cause','document_version')),
  entity_id        uuid not null,
  storage_path     text not null unique,
  file_name        text not null,
  mime_type        text not null,
  size_bytes       bigint not null check (size_bytes > 0 and size_bytes <= 26214400),
  sha256           text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by      uuid default auth.uid() references auth.users(id),
  created_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  -- La ruta debe empezar con la organización: Storage aplica la misma regla.
  check (split_part(storage_path, '/', 1) = organization_id::text)
);
create index attachments_entity_idx on public.attachments(entity_type, entity_id) where deleted_at is null;

-- ---------------------------------------------------------------------
-- Disparadores de documentos
-- ---------------------------------------------------------------------
create or replace function app.documents_before_write()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'draft';
    new.current_version_id := null;
    new.created_by := auth.uid();
    if new.code is null or length(trim(new.code)) = 0 then
      new.code := app.next_code(new.organization_id, case new.doc_type
        when 'manual' then 'MN' when 'policy' then 'PO' when 'procedure' then 'PR'
        when 'instruction' then 'IT' when 'form' then 'FO' when 'record' then 'RG'
        when 'matrix' then 'MA' else 'DE' end);
    end if;
  else
    if new.organization_id <> old.organization_id then
      raise exception 'Un documento no puede cambiar de organización';
    end if;
    new.updated_at := now();
  end if;
  perform app.assert_member(new.organization_id, new.owner_id);
  perform app.assert_member(new.organization_id, new.approver_id);
  return new;
end $$;

create trigger documents_before_write before insert or update on public.documents
  for each row execute function app.documents_before_write();
create trigger documents_audit after insert or update or delete on public.documents
  for each row execute function app.audit_trigger();

create or replace function app.versions_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.status := 'draft';
  new.prepared_by := auth.uid();
  new.approved_by := null; new.approved_at := null;
  new.reviewed_by := null; new.reviewed_at := null; new.obsoleted_at := null;
  if new.version_label is null or length(trim(new.version_label)) = 0 then
    select (count(*) + 1)::text into new.version_label
    from public.document_versions where document_id = new.document_id;
  end if;
  if exists (select 1 from public.document_versions v
             where v.document_id = new.document_id and v.status in ('draft','in_review')) then
    raise exception 'Ya hay una versión en elaboración o revisión para este documento'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create or replace function app.versions_before_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_segregation boolean;
begin
  if new.document_id <> old.document_id or new.organization_id <> old.organization_id then
    raise exception 'Una versión no puede moverse a otro documento';
  end if;

  if new.status = old.status then
    if old.status <> 'draft' and (new.change_summary is distinct from old.change_summary
                                  or new.attachment_id is distinct from old.attachment_id
                                  or new.version_label is distinct from old.version_label) then
      raise exception 'Solo se modifica el contenido de una versión en borrador'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if v_uid is null then
    raise exception 'La revisión y aprobación de documentos requiere un usuario autenticado'
      using errcode = 'insufficient_privilege';
  end if;

  if (old.status, new.status) = ('draft','in_review') then
    if not (app.has_perm(new.organization_id, 'document.edit') or old.prepared_by = v_uid) then
      raise exception 'No tiene permiso para enviar a revisión' using errcode = 'insufficient_privilege';
    end if;
    if new.attachment_id is null then
      raise exception 'La versión necesita un archivo antes de enviarse a revisión' using errcode = 'check_violation';
    end if;
  elsif (old.status, new.status) = ('in_review','draft') then
    if not app.has_perm(new.organization_id, 'document.approve') then
      raise exception 'No tiene permiso para devolver la versión' using errcode = 'insufficient_privilege';
    end if;
    new.reviewed_by := v_uid; new.reviewed_at := now();
  elsif (old.status, new.status) = ('in_review','approved') then
    if not app.has_perm(new.organization_id, 'document.approve') then
      raise exception 'No tiene permiso para aprobar documentos' using errcode = 'insufficient_privilege';
    end if;
    select coalesce((o.settings->>'require_approval_segregation')::boolean, false)
      into v_segregation from public.organizations o where o.id = new.organization_id;
    if v_segregation and old.prepared_by = v_uid then
      raise exception 'La organización exige que apruebe una persona distinta de quien elaboró'
        using errcode = 'check_violation';
    end if;
    -- La versión vigente anterior pasa a obsoleta
    update public.document_versions
      set status = 'obsolete', obsoleted_at = now()
      where document_id = new.document_id and status = 'approved' and id <> new.id;
    new.approved_by := v_uid; new.approved_at := now();
    new.reviewed_by := coalesce(new.reviewed_by, v_uid); new.reviewed_at := coalesce(new.reviewed_at, now());
    new.effective_on := coalesce(new.effective_on, current_date);
  elsif (old.status, new.status) = ('approved','obsolete') then
    if not app.has_perm(new.organization_id, 'document.approve') then
      raise exception 'No tiene permiso para dar de baja documentos' using errcode = 'insufficient_privilege';
    end if;
    new.obsoleted_at := now();
  else
    raise exception 'Transición de versión no permitida: % → %', old.status, new.status
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create or replace function app.versions_after_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'approved' and old.status <> 'approved' then
    update public.documents d
      set current_version_id = new.id,
          status = 'current',
          next_review_on = (new.effective_on + make_interval(months => d.review_interval_months))::date
      where d.id = new.document_id;
  elsif new.status = 'in_review' and old.status = 'draft' then
    update public.documents d set status = 'in_review'
      where d.id = new.document_id and d.current_version_id is null;
  elsif new.status = 'obsolete' and old.status = 'approved' then
    update public.documents d set status = 'obsolete'
      where d.id = new.document_id and d.current_version_id = new.id;
  end if;
  return null;
end $$;

create trigger versions_before_insert before insert on public.document_versions
  for each row execute function app.versions_before_insert();
create trigger versions_before_update before update on public.document_versions
  for each row execute function app.versions_before_update();
create trigger versions_after_update after update on public.document_versions
  for each row execute function app.versions_after_update();
create trigger versions_audit after insert or update or delete on public.document_versions
  for each row execute function app.audit_trigger();
create trigger attachments_audit after insert or update or delete on public.attachments
  for each row execute function app.audit_trigger();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.documents         enable row level security;
alter table public.document_versions enable row level security;
alter table public.attachments       enable row level security;

create policy documents_read on public.documents for select to authenticated
  using (app.is_member(organization_id) and deleted_at is null);
create policy documents_insert on public.documents for insert to authenticated
  with check (app.has_perm(organization_id, 'document.create'));
create policy documents_update on public.documents for update to authenticated
  using (app.has_perm(organization_id, 'document.edit') or app.has_perm(organization_id, 'document.approve'))
  with check (app.is_member(organization_id));

create policy versions_read on public.document_versions for select to authenticated
  using (app.is_member(organization_id));
create policy versions_insert on public.document_versions for insert to authenticated
  with check (app.has_perm(organization_id, 'document.edit'));
create policy versions_update on public.document_versions for update to authenticated
  using (app.has_perm(organization_id, 'document.edit') or app.has_perm(organization_id, 'document.approve'))
  with check (app.is_member(organization_id));

create policy attachments_read on public.attachments for select to authenticated
  using (app.is_member(organization_id) and deleted_at is null);
create policy attachments_insert on public.attachments for insert to authenticated
  with check (exists (select 1 from public.memberships m
                          where m.organization_id = attachments.organization_id
                            and m.user_id = auth.uid() and m.active and m.role <> 'viewer'));

grant select, insert, update on public.documents, public.document_versions to authenticated;
grant select, insert on public.attachments to authenticated;
