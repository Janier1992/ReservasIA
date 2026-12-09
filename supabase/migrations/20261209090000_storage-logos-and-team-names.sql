-- Primera migración sobre Supabase (después de la importación desde InsForge).
--
-- 1) Logos de los negocios (bucket público business-logos): cualquiera puede
--    verlos por su URL pública, pero solo el dueño o un admin del negocio
--    puede subir, reemplazar o borrar archivos bajo "<organization_id>/...".
--    La subida usa upsert, que en Supabase también necesita poder leer la fila.
-- 2) Nombres del equipo: el panel ya no puede leer perfiles de otros usuarios
--    con el SDK (en InsForge era auth.getProfile); esta función devuelve el
--    nombre de cada miembro del negocio, solo a quien pertenece a ese negocio.

drop policy if exists "business_logos_select" on storage.objects;
create policy "business_logos_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'business-logos' and public.is_org_admin_or_owner_for_storage_key(name));

drop policy if exists "business_logos_insert" on storage.objects;
create policy "business_logos_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'business-logos' and public.is_org_admin_or_owner_for_storage_key(name));

drop policy if exists "business_logos_update" on storage.objects;
create policy "business_logos_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'business-logos' and public.is_org_admin_or_owner_for_storage_key(name))
  with check (bucket_id = 'business-logos' and public.is_org_admin_or_owner_for_storage_key(name));

drop policy if exists "business_logos_delete" on storage.objects;
create policy "business_logos_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'business-logos' and public.is_org_admin_or_owner_for_storage_key(name));

create or replace function public.get_organization_member_names(p_organization_id uuid)
returns table (user_id uuid, name text)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
  select m.user_id, nullif(btrim(u.raw_user_meta_data ->> 'name'), '')
  from public.organization_members m
  join auth.users u on u.id = m.user_id
  where m.organization_id = p_organization_id
    and public.is_org_member(p_organization_id);
$$;

revoke all on function public.get_organization_member_names(uuid) from public, anon;
grant execute on function public.get_organization_member_names(uuid) to authenticated;
