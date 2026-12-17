-- =====================================================================
-- QUALITYFLOW · 0005 · Configuración exclusiva de Supabase
-- Storage (bucket privado de evidencias) y tareas programadas.
-- Esta migración no corre en las pruebas locales (usa esquemas propios
-- de Supabase: storage, cron, net, vault).
--
-- ANTES DE APLICARLA: Database → Extensions → habilitar pg_cron.
-- El worker de correos y Drive se programa aparte (…0006), cuando la app
-- ya está publicada y existe el secreto CRON_SECRET.
-- =====================================================================

-- Bucket privado. Límite de 25 MB por archivo; tipos permitidos.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 26214400, array[
  'application/pdf','image/png','image/jpeg','image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain','text/csv'
])
on conflict (id) do nothing;

-- La primera carpeta de la ruta es la organización: <org_id>/<entidad>/<id>/<archivo>
create or replace function app.storage_org(p_name text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end $$;
grant execute on function app.storage_org(text) to authenticated;

create policy "evidence_read" on storage.objects for select to authenticated
  using (bucket_id = 'evidence' and app.is_member(app.storage_org(name)));

create policy "evidence_upload" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'evidence'
    and exists (select 1 from public.memberships m
                where m.organization_id = app.storage_org(name)
                  and m.user_id = auth.uid() and m.active and m.role <> 'viewer')
  );
-- Sin UPDATE ni DELETE para usuarios: las evidencias no se reemplazan ni se borran.

-- Tareas programadas
select cron.schedule('qf-daily-alerts', '0 11 * * *', $$ select app.daily_alerts(); $$);  -- 08:00 ART
