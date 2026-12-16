-- Local proposal only; requires the separate draft migration first. No cloud execution.
begin;
do $$ begin
 if position('''drafts''' in pg_get_functiondef('public.teashop_admin_catalog_read(text,jsonb)'::regprocedure))=0 then
   raise exception 'DRAFT_MIGRATION_REQUIRED';
 end if;
end $$;
alter table public.products add column measurement_unit_explicit boolean not null default true;
create or replace function admin_private.catalog_product(p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select admin_private.catalog_product_legacy(p_id)||jsonb_build_object('measurementUnit',p.measurement_unit,'measurementUnitExplicit',p.measurement_unit_explicit,
 'images',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'displayUrl','/api/admin/images/'||i.id||'/display') order by i.display_order,i.id)
 from public.product_images i where i.product_id=p.id and i.deleted_at is null and i.display_version_id is not null),'[]'))
 from public.products p where p.id=p_id;
$$;

create or replace function public.teashop_admin_catalog_save(p_token_hash text,p_kind text,p_command jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare variant jsonb; actor uuid; e jsonb:=p_command->'entity'; item uuid:=(e->>'id')::uuid; cmd uuid:=(p_command->>'requestId')::uuid;
 prior admin_private.media_commands%rowtype; result jsonb; key text; m record; location uuid; measurement text; old_categories jsonb; old_unit text; image uuid; ids uuid[]; idx integer:=0; a admin_private.image_uploads%rowtype;
begin
 perform pg_advisory_xact_lock(162026,19);
 select u.id into actor from admin_private.admin_sessions s join admin_private.admin_users u on u.id=s.admin_id
 where s.token_hash=p_token_hash and s.revoked_at is null and s.expires_at>now() and u.active and u.role='owner'
 and ((s.kind='telegram' and s.subject=u.telegram_id::text) or (s.kind='browser' and s.subject=u.auth_user_id::text)) for share of s,u;
 if actor is null then raise exception 'ADMIN_SESSION_REQUIRED'; end if;
 select * into prior from admin_private.media_commands where request_id=cmd;
 if found then
   if prior.actor_id<>actor or prior.kind<>p_kind or prior.payload<>p_command->'entity' then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
   return prior.result;
 end if;
 if exists(select 1 from admin_private.catalog_commands where request_id=cmd) then
   if e ? 'imageIds' or e ? 'measurementUnit' or e ? 'catalogKey' then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
   return admin_private.catalog_save_legacy(p_token_hash,p_kind,p_command);
 end if;
 if p_kind='locations' then
   select map_key into key from public.locations where id=item;
   if key is not null then
     select coalesce(jsonb_agg(c.id order by c.id),'[]') into old_categories from public.categories c join lateral admin_private.category_map(c.catalog_key) mapped on true where mapped.map_key=key;
     if e->'categoryIds'<>old_categories then raise exception 'LOCATION_MISMATCH'; end if;
   end if;
 end if;
 if p_kind='products' then
   if jsonb_typeof(e->'variants') is distinct from 'array' then raise exception 'CATALOG_INVALID'; end if;
   for variant in select value from jsonb_array_elements(e->'variants') loop
     if jsonb_typeof(variant->'amount') is distinct from 'number' or (variant->>'amount') !~ '^[0-9]{1,9}(\.[0-9]{1,3})?$' then raise exception 'CATALOG_INVALID'; end if;
     if (variant->>'amount')::numeric<=0 or (variant->>'amount')::numeric>=1000000000 or (variant->>'unit'='pcs' and trunc((variant->>'amount')::numeric)<>(variant->>'amount')::numeric) then raise exception 'CATALOG_INVALID'; end if;
   end loop;
   if exists(select 1 from jsonb_array_elements(e->'variants') v group by v->>'unit',(v->>'amount')::numeric having count(*)>1) then raise exception 'CATALOG_INVALID'; end if;
   if e ? 'measurementUnitExplicit' and jsonb_typeof(e->'measurementUnitExplicit')<>'boolean' then raise exception 'CATALOG_INVALID'; end if;
   select coalesce(jsonb_agg(category_id order by category_id),'[]') into old_categories from public.product_categories where product_id=item;
   if jsonb_array_length(e->'categoryIds')=1 then
     select catalog_key into key from public.categories where id=(e->'categoryIds'->>0)::uuid;
     if key is null and (not exists(select 1 from public.products where id=item) or e->'categoryIds'<>old_categories) then raise exception 'CATEGORY_UNAVAILABLE'; end if;
     if key is not null then
       select * into m from admin_private.category_map(key);
       select id into location from public.locations where map_key=m.map_key;
       if location is null then raise exception 'CATEGORY_UNAVAILABLE'; end if;
       if e->'locationIds'<>jsonb_build_array(location) then raise exception 'LOCATION_MISMATCH'; end if;
       e:=jsonb_set(e,'{locationIds}',jsonb_build_array(location));
       select measurement_unit into old_unit from public.products where id=item;
       measurement:=coalesce(e->>'measurementUnit',old_unit);
       if measurement is null then select min(v->>'unit') into measurement from jsonb_array_elements(e->'variants') v; end if;
       measurement:=coalesce(measurement,m.unit);
       if measurement is null then select min(v.unit) into measurement from public.product_variants v where v.product_id=item and not v.retired; end if;
       if measurement is null then measurement:='g'; end if;
       if measurement not in ('g','pcs') then raise exception 'MEDIA_INVALID'; end if;
       -- Legacy incompatible variants may remain unchanged, never silently converted.
       if exists(select 1 from jsonb_array_elements(e->'variants') v where v->>'unit'<>measurement and not exists(select 1 from public.product_variants old where old.id=(v->>'id')::uuid and old.product_id=item and old.unit=v->>'unit' and old.amount=(v->>'amount')::numeric and not old.retired)) then raise exception 'UNIT_MISMATCH'; end if;
     end if;
   elsif e->>'status'='draft' and e->'categoryIds'='[]'::jsonb and e->'locationIds'='[]'::jsonb then
     -- Explicitly incomplete drafts only. Publication still runs all legacy checks.
     select measurement_unit into old_unit from public.products where id=item;
     measurement:=coalesce(e->>'measurementUnit',old_unit,'g');
     if measurement not in ('g','pcs') then raise exception 'UNIT_MISMATCH'; end if;
     if exists(select 1 from jsonb_array_elements(e->'variants') v where v->>'unit'<>measurement and not exists(select 1 from public.product_variants old where old.id=(v->>'id')::uuid and old.product_id=item and old.unit=v->>'unit' and old.amount=(v->>'amount')::numeric and not old.retired)) then raise exception 'UNIT_MISMATCH'; end if;
   elsif (select revision from public.products where id=item) is null or e->'categoryIds'<>old_categories then raise exception 'CATEGORY_UNAVAILABLE'; end if;
   -- Existing multi-category products also persist their explicit product unit.
   if measurement is null then
     select measurement_unit into old_unit from public.products where id=item;
     measurement:=coalesce(e->>'measurementUnit',old_unit);
     if measurement is null then select min(v->>'unit') into measurement from jsonb_array_elements(e->'variants') v; end if;
     measurement:=coalesce(measurement,'g');
   end if;
   if measurement not in ('g','pcs') then raise exception 'UNIT_MISMATCH'; end if;
   if exists(select 1 from jsonb_array_elements(e->'variants') v where v->>'unit'<>measurement and not exists(select 1 from public.product_variants old where old.id=(v->>'id')::uuid and old.product_id=item and old.unit=v->>'unit' and old.amount=(v->>'amount')::numeric and not old.retired)) then raise exception 'UNIT_MISMATCH'; end if;
   if e ? 'imageIds' then
     if jsonb_typeof(e->'imageIds')<>'array' or jsonb_array_length(e->'imageIds')>10 then raise exception 'MEDIA_INVALID'; end if;
     select coalesce(array_agg(value::uuid),'{}') into ids from jsonb_array_elements_text(e->'imageIds');
     if cardinality(ids)<>(select count(distinct x) from unnest(ids) x) then raise exception 'MEDIA_INVALID'; end if;
     foreach image in array ids loop
       if exists(select 1 from public.product_images where id=image and (product_id<>item or deleted_at is not null)) then raise exception 'MEDIA_NOT_FOUND'; end if;
       if not exists(select 1 from public.product_images where id=image and product_id=item and deleted_at is null) and not exists(select 1 from admin_private.image_uploads where id=image and product_id=item and actor_id=actor and state='ready') then raise exception 'MEDIA_NOT_FOUND'; end if;
     end loop;
   end if;
 end if;
 result:=admin_private.catalog_save_legacy(p_token_hash,p_kind,jsonb_set(p_command,'{entity}',e-'imageIds'-'measurementUnit'-'measurementUnitExplicit'-'images'-'catalogKey'));
 if p_kind='categories' and e ? 'catalogKey' then
   key:=e->>'catalogKey'; select * into m from admin_private.category_map(key);
   if m.map_key is null then raise exception 'CATEGORY_UNAVAILABLE'; end if;
   if exists(select 1 from public.categories where id=item and catalog_key is distinct from key) and exists(select 1 from public.product_categories pc where pc.category_id=item) then raise exception 'ENTITY_IN_USE'; end if;
   insert into public.locations(name,status,display_order,map_key) values(m.label,e->>'status',0,m.map_key) on conflict(map_key) do update set status=case when excluded.status='published' then 'published' else public.locations.status end returning id into location;
   update public.categories set catalog_key=key where id=item;
   insert into public.location_categories(location_id,category_id) values(location,item) on conflict do nothing;
   delete from public.location_categories where category_id=item and location_id<>location;
   result:=result||jsonb_build_object('catalogKey',key);
 elsif p_kind='products' then
   if measurement is not null then update public.products set measurement_unit=measurement, measurement_unit_explicit=coalesce((e->>'measurementUnitExplicit')::boolean,measurement_unit_explicit) where id=item; end if;
   if ids is not null then
     update public.product_images set is_primary=false where product_id=item;
     update public.product_images set deleted_at=now(),display_version_id=null where product_id=item and deleted_at is null and not(id=any(ids));
     update admin_private.image_uploads set deleted_at=now() where product_id=item and state='attached' and not(id=any(ids)) and deleted_at is null;
     foreach image in array ids loop
       if not exists(select 1 from public.product_images where id=image) then
         select * into a from admin_private.image_uploads where id=image for update;
         insert into public.product_images(id,product_id,display_order) values(image,item,idx);
         insert into public.image_versions(id,image_id,version,kind,bucket,object_key,sha256,mime,size_bytes) values(gen_random_uuid(),image,1,'original','teashop-media',image||'/original',a.original_sha,a.mime,a.size_bytes);
         insert into public.image_versions(id,image_id,version,kind,bucket,object_key,sha256,mime,size_bytes,approval,approved_at) values(gen_random_uuid(),image,2,'processed','teashop-media',image||'/display',a.display_sha,'image/webp',a.display_size,'approved',now()) returning id into location;
         update public.product_images set display_version_id=location where id=image;
         update admin_private.image_uploads set state='attached' where id=image;
       end if;
       update public.product_images set display_order=idx,is_primary=(idx=0) where id=image;
       idx:=idx+1;
     end loop;
   end if;
   result:=admin_private.catalog_product(item);
 end if;
 insert into admin_private.media_commands(request_id,actor_id,kind,payload,result) values(cmd,actor,p_kind,p_command->'entity',result);
 return result;
end $$;

create or replace function public.teashop_admin_catalog_read(p_token_hash text,p_query jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 result:=admin_private.catalog_read_legacy(p_token_hash,p_query);
 return result||jsonb_build_object('productUnits',jsonb_build_object('version',1),'drafts',jsonb_build_object('version',1),'media',jsonb_build_object('version',1),
 'locations',(select coalesce(jsonb_agg(e||jsonb_build_object('mapKey',l.map_key) order by l.display_order,l.id),'[]') from jsonb_array_elements(result->'locations') e join public.locations l on l.id=(e->>'id')::uuid),
 'categories',(select coalesce(jsonb_agg(e||jsonb_build_object('catalogKey',c.catalog_key) order by c.display_order,c.id),'[]') from jsonb_array_elements(result->'categories') e join public.categories c on c.id=(e->>'id')::uuid),
 'editor',jsonb_build_object('version',1,'categoryBindings',coalesce((select jsonb_agg(jsonb_build_object('categoryId',c.id,'catalogKey',c.catalog_key,'locationId',l.id) order by c.id)
 from public.categories c join lateral admin_private.category_map(c.catalog_key) m on true join public.locations l on l.map_key=m.map_key),'[]')));
end $$;

revoke all on function public.teashop_admin_catalog_save(text,text,jsonb),public.teashop_admin_catalog_read(text,jsonb) from public,anon,authenticated;
grant execute on function public.teashop_admin_catalog_save(text,text,jsonb),public.teashop_admin_catalog_read(text,jsonb) to service_role;
commit;
