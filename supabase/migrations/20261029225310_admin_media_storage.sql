-- Local implementation only. No buckets, seeds, Auth changes or cloud activation.
begin;
-- Storage was not activated by Foundation. Never silently reinterpret pre-existing image history.
do $$ begin
 if exists(select 1 from public.product_images) or exists(select 1 from public.image_versions) then raise exception 'LEGACY_IMAGE_IMPORT_REQUIRED'; end if;
end $$;
alter table public.categories add column catalog_key text check (catalog_key in ('puer','oolong','gaba','green','red','black','white','yellow','herbal','teaware','other'));
alter table public.locations add column map_key text unique check (map_key in ('puer-island','oolong-valley','gaba-city','green-gardens','red-mountains','white-peaks','yellow-ravine','herbal-fields','teaware-shop','treasury'));
alter table public.products add column measurement_unit text check (measurement_unit in ('g','pcs'));
alter table public.product_images add column deleted_at timestamptz;
alter table admin_private.audit_events drop constraint audit_events_action_check;
alter table admin_private.audit_events add constraint audit_events_action_check check(action in ('owner.bootstrap','session.telegram','session.browser','session.logout','products.save','categories.save','locations.save','images.reserve','images.complete','images.purge'));
create table admin_private.image_uploads (
 id uuid primary key, actor_id uuid not null references admin_private.admin_users on delete restrict,
 product_id uuid not null, mime text not null check(mime in ('image/jpeg','image/png','image/webp')),
 size_bytes bigint not null check(size_bytes between 1 and 10485760),
 state text not null default 'pending' check(state in ('pending','processing','ready','attached','cancelled')),
 lease_id uuid, lease_until timestamptz, original_sha text, display_sha text, display_size integer, purged_at timestamptz, purge_backup_id uuid,
 width integer, height integer, created_at timestamptz not null default now(), deleted_at timestamptz,
 check(original_sha is null or original_sha ~ '^[a-f0-9]{64}$'), check(display_sha is null or display_sha ~ '^[a-f0-9]{64}$'),
 check(display_size is null or display_size between 1 and 2097152),
 check(width is null or width between 1 and 1600),check(height is null or height between 1 and 1600)
);
create index image_uploads_actor on admin_private.image_uploads(actor_id,state);
create index image_uploads_product on admin_private.image_uploads(product_id,state);
create table admin_private.media_commands (
 request_id uuid primary key, actor_id uuid not null references admin_private.admin_users on delete restrict,
 kind text not null, payload jsonb not null, result jsonb not null, created_at timestamptz not null default now()
);
create index media_commands_actor on admin_private.media_commands(actor_id);
alter table admin_private.image_uploads enable row level security;
alter table admin_private.image_uploads force row level security;
alter table admin_private.media_commands enable row level security;
alter table admin_private.media_commands force row level security;
revoke all on admin_private.image_uploads,admin_private.media_commands from public,anon,authenticated;
grant select,insert,update on admin_private.image_uploads to service_role;
grant select,insert on admin_private.media_commands to service_role;

create function admin_private.catalog_product_legacy(p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',p.id,'name',p.name,'description',p.description,'status',p.status,'displayOrder',p.display_order,'revision',p.revision,
 'categoryIds',coalesce((select jsonb_agg(category_id order by category_id) from public.product_categories where product_id=p.id),'[]'),
 'locationIds',coalesce((select jsonb_agg(location_id order by location_id) from public.product_locations where product_id=p.id),'[]'),
 'variants',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'unit',v.unit,'amount',v.amount,'priceMinor',v.price_minor,'available',v.available,'displayOrder',v.display_order) order by v.display_order,v.id)
 from public.product_variants v where v.product_id=p.id and not v.retired),'[]')) from public.products p where p.id=p_id;
$$;
create function admin_private.catalog_read_legacy(p_token_hash text,p_query jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; needle text:=coalesce(p_query->>'search',''); state text:=coalesce(p_query->>'status','all'); skip integer:=coalesce((p_query->>'offset')::integer,0); item uuid:=(p_query->>'id')::uuid;
begin
 if public.teashop_admin_session_get(p_token_hash) is null then raise exception 'ADMIN_SESSION_REQUIRED'; end if;
 if length(needle)>100 or skip<0 or skip>1000000 or state not in ('all','draft','published','archived') then raise exception 'CATALOG_INVALID'; end if;
 select jsonb_build_object('products',coalesce((select jsonb_agg(admin_private.catalog_product(p.id) order by p.display_order,p.id) from
   (select * from public.products where (item is null or id=item) and (state='all' or status=state) and position(lower(needle) in lower(name))>0 order by display_order,id limit 30 offset skip) p),'[]'),
 'total',(select count(*) from public.products where (item is null or id=item) and (state='all' or status=state) and position(lower(needle) in lower(name))>0),
 'categories',coalesce((select jsonb_agg(jsonb_build_object('id',id,'revision',revision,'name',name,'status',status,'displayOrder',display_order,'categoryIds','[]'::jsonb) order by display_order,id) from public.categories),'[]'),
 'locations',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'revision',l.revision,'name',l.name,'status',l.status,'displayOrder',l.display_order,
 'categoryIds',coalesce((select jsonb_agg(category_id order by category_id) from public.location_categories where location_id=l.id),'[]')) order by l.display_order,l.id) from public.locations l),'[]')) into result;
 return result;
end $$;
create function admin_private.catalog_save_legacy(p_token_hash text,p_kind text,p_command jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare actor uuid; e jsonb:=p_command->'entity'; item uuid:=(e->>'id')::uuid; expected integer:=(e->>'revision')::integer;
 current_revision integer; next_revision integer; command_id uuid:=(p_command->>'requestId')::uuid; previous admin_private.catalog_commands%rowtype;
 v jsonb; link uuid; saved jsonb; state text:=e->>'status'; v_ids uuid[];
begin
 -- Короткая сериализация каталога не даёт публикации/архивации связей пересечься.
 -- Один магазин/owner, никаких внешних вызовов внутри транзакции.
 perform pg_advisory_xact_lock(162026,19);
 -- Повторная проверка в той же транзакции. Отзыв роли/сессии не может пересечь commit.
 select a.id into actor from admin_private.admin_sessions s join admin_private.admin_users a on a.id=s.admin_id
 where s.token_hash=p_token_hash and s.revoked_at is null and s.expires_at>now() and a.active and a.role='owner'
 and ((s.kind='telegram' and s.subject=a.telegram_id::text) or (s.kind='browser' and s.subject=a.auth_user_id::text)) for share of s,a;
 if actor is null then raise exception 'ADMIN_SESSION_REQUIRED'; end if;
 if p_kind not in ('products','categories','locations') or item is null or command_id is null or expected is null or expected<0 or
 jsonb_typeof(e)<>'object' or state is null or state not in ('draft','published','archived') or
 coalesce(length(btrim(e->>'name')),0) not between 1 and (case when p_kind='products' then 200 else 100 end) or
 (e->>'displayOrder')::integer<0 then raise exception 'CATALOG_INVALID'; end if;
 select * into previous from admin_private.catalog_commands c where c.request_id=command_id;
 if found then
   if previous.actor_id<>actor or previous.kind<>p_kind or previous.payload<>e then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
   return previous.result;
 end if;
 if p_kind='products' then select revision into current_revision from public.products where id=item for update;
 elsif p_kind='categories' then select revision into current_revision from public.categories where id=item for update;
 else select revision into current_revision from public.locations where id=item for update; end if;
 if (current_revision is null and expected<>0) or (current_revision is not null and current_revision<>expected) then raise exception 'CATALOG_CONFLICT'; end if;
 next_revision:=coalesce(current_revision,0)+1;
 if p_kind='products' then
   if jsonb_typeof(e->'variants') is distinct from 'array' or jsonb_typeof(e->'categoryIds') is distinct from 'array' or jsonb_typeof(e->'locationIds') is distinct from 'array' then raise exception 'CATALOG_INVALID'; end if;
   if jsonb_array_length(e->'variants')>50 or jsonb_array_length(e->'categoryIds')>50 or jsonb_array_length(e->'locationIds')>50 then raise exception 'CATALOG_INVALID'; end if;
   if state='published' and (jsonb_array_length(e->'categoryIds')=0 or not exists(select 1 from jsonb_array_elements(e->'variants') x where x->>'available'='true')) then raise exception 'PUBLISH_REQUIREMENTS'; end if;
   for link in select value::uuid from jsonb_array_elements_text(e->'categoryIds') loop
     if not exists(select 1 from public.categories where id=link and (state<>'published' or status='published')) then raise exception 'CATEGORY_UNAVAILABLE'; end if;
   end loop;
   for link in select value::uuid from jsonb_array_elements_text(e->'locationIds') loop
     if not exists(select 1 from public.locations where id=link and (state<>'published' or status='published')) then raise exception 'LOCATION_UNAVAILABLE'; end if;
   end loop;
   -- ID фасовки чужого товара нельзя переместить/переписать.
   if exists(select 1 from public.product_variants where id in (select (x->>'id')::uuid from jsonb_array_elements(e->'variants') x) and product_id<>item) then raise exception 'VARIANT_OWNERSHIP'; end if;
   select array_agg((x->>'id')::uuid) into v_ids from jsonb_array_elements(e->'variants') x;
   if cardinality(v_ids)<>(select count(distinct x) from unnest(v_ids) x) then raise exception 'CATALOG_INVALID'; end if;
   insert into public.products(id,name,description,status,display_order,revision) values(item,btrim(e->>'name'),e->>'description',state,(e->>'displayOrder')::integer,next_revision)
   on conflict(id) do update set name=excluded.name,description=excluded.description,status=excluded.status,display_order=excluded.display_order,revision=excluded.revision,updated_at=clock_timestamp();
   -- Снятые фасовки сохраняют ID и ссылки order_items; удалений нет.
   update public.product_variants set retired=true,available=false where product_id=item;
   for v in select value from jsonb_array_elements(e->'variants') loop
     if (v->>'displayOrder')::integer<0 then raise exception 'CATALOG_INVALID'; end if;
     insert into public.product_variants(id,product_id,name,unit,amount,price_minor,available,display_order,retired)
     values((v->>'id')::uuid,item,btrim(v->>'name'),v->>'unit',(v->>'amount')::numeric,(v->>'priceMinor')::bigint,(v->>'available')::boolean,(v->>'displayOrder')::integer,false)
     on conflict(id) do update set name=excluded.name,unit=excluded.unit,amount=excluded.amount,price_minor=excluded.price_minor,available=excluded.available,display_order=excluded.display_order,retired=false;
   end loop;
   delete from public.product_categories where product_id=item;
   insert into public.product_categories select item,value::uuid from jsonb_array_elements_text(e->'categoryIds');
   delete from public.product_locations where product_id=item;
   insert into public.product_locations select item,value::uuid from jsonb_array_elements_text(e->'locationIds');
   saved:=admin_private.catalog_product(item);
 else
   if p_kind='categories' then
     if state<>'published' and (exists(select 1 from public.product_categories r join public.products p on p.id=r.product_id where r.category_id=item and p.status='published') or
       exists(select 1 from public.location_categories r join public.locations l on l.id=r.location_id where r.category_id=item and l.status='published')) then raise exception 'ENTITY_IN_USE'; end if;
     insert into public.categories(id,name,status,display_order,revision) values(item,btrim(e->>'name'),state,(e->>'displayOrder')::integer,next_revision)
     on conflict(id) do update set name=excluded.name,status=excluded.status,display_order=excluded.display_order,revision=excluded.revision;
   else
     if state<>'published' and exists(select 1 from public.product_locations r join public.products p on p.id=r.product_id where r.location_id=item and p.status='published') then raise exception 'ENTITY_IN_USE'; end if;
     if jsonb_typeof(e->'categoryIds') is distinct from 'array' or jsonb_array_length(e->'categoryIds')>50 then raise exception 'CATALOG_INVALID'; end if;
     for link in select value::uuid from jsonb_array_elements_text(e->'categoryIds') loop
       if not exists(select 1 from public.categories where id=link and (state<>'published' or status='published')) then raise exception 'CATEGORY_UNAVAILABLE'; end if;
     end loop;
     insert into public.locations(id,name,status,display_order,revision) values(item,btrim(e->>'name'),state,(e->>'displayOrder')::integer,next_revision)
     on conflict(id) do update set name=excluded.name,status=excluded.status,display_order=excluded.display_order,revision=excluded.revision;
     delete from public.location_categories where location_id=item;
     insert into public.location_categories select item,value::uuid from jsonb_array_elements_text(e->'categoryIds');
   end if;
   saved:=e||jsonb_build_object('revision',next_revision,'name',btrim(e->>'name'));
 end if;
 insert into admin_private.audit_events(actor_id,action,entity_id,revision) values(actor,p_kind||'.save',item,next_revision);
 insert into admin_private.catalog_commands(request_id,actor_id,kind,payload,result) values(command_id,actor,p_kind,e,saved);
 return saved;
end $$;
create function admin_private.category_map(p_key text) returns table(map_key text,label text,unit text)
language sql immutable security invoker set search_path='' as $$
 select m,l,u from (values
 ('puer','puer-island','Остров пуэра','g'),('oolong','oolong-valley','Долина улунов','g'),
 ('gaba','gaba-city','Город габбы','g'),('green','green-gardens','Сады зелёного чая','g'),
 ('red','red-mountains','Красные горы','g'),('black','red-mountains','Красные горы','g'),
 ('white','white-peaks','Белые вершины','g'),('yellow','yellow-ravine','Жёлтый туманный овраг','g'),
 ('herbal','herbal-fields','Травяные просторы','g'),('teaware','teaware-shop','Посудная лавка','pcs'),
 ('other','treasury','Чайная сокровищница',null)) t(k,m,l,u) where k=p_key;
$$;

create or replace function admin_private.catalog_product(p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select admin_private.catalog_product_legacy(p_id)||jsonb_build_object('measurementUnit',p.measurement_unit,
 'images',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'displayUrl','/api/admin/images/'||i.id||'/display') order by i.display_order,i.id)
 from public.product_images i where i.product_id=p.id and i.deleted_at is null and i.display_version_id is not null),'[]'))
 from public.products p where p.id=p_id;
$$;

create or replace function public.teashop_admin_catalog_read(p_token_hash text,p_query jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 result:=admin_private.catalog_read_legacy(p_token_hash,p_query);
 return result||jsonb_build_object('media',jsonb_build_object('version',1),
 'locations',(select coalesce(jsonb_agg(e||jsonb_build_object('mapKey',l.map_key) order by l.display_order,l.id),'[]') from jsonb_array_elements(result->'locations') e join public.locations l on l.id=(e->>'id')::uuid),
 'categories',(select coalesce(jsonb_agg(e||jsonb_build_object('catalogKey',c.catalog_key) order by c.display_order,c.id),'[]') from jsonb_array_elements(result->'categories') e join public.categories c on c.id=(e->>'id')::uuid),
 'editor',jsonb_build_object('version',1,'categoryBindings',coalesce((select jsonb_agg(jsonb_build_object('categoryId',c.id,'catalogKey',c.catalog_key,'locationId',l.id) order by c.id)
 from public.categories c join lateral admin_private.category_map(c.catalog_key) m on true join public.locations l on l.map_key=m.map_key),'[]')));
end $$;

create function public.teashop_admin_media(p_token_hash text,p_operation text,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare actor uuid; item uuid:=(p_payload->>'id')::uuid; product uuid:=(p_payload->>'productId')::uuid; a admin_private.image_uploads%rowtype;
begin
 perform pg_advisory_xact_lock(162026,19);
 select u.id into actor from admin_private.admin_sessions s join admin_private.admin_users u on u.id=s.admin_id
 where s.token_hash=p_token_hash and s.revoked_at is null and s.expires_at>now() and u.active and u.role='owner'
 and ((s.kind='telegram' and s.subject=u.telegram_id::text) or (s.kind='browser' and s.subject=u.auth_user_id::text)) for share of s,u;
 if actor is null then raise exception 'ADMIN_SESSION_REQUIRED'; end if;
 if p_operation='reserve' then
   if item is null or product is null or p_payload->>'mime' not in ('image/jpeg','image/png','image/webp') or
     (p_payload->>'size')::bigint not between 1 and 10485760 then raise exception 'MEDIA_INVALID'; end if;
   select * into a from admin_private.image_uploads where id=item for update;
   if found then
     if a.actor_id<>actor or a.product_id<>product or a.mime<>p_payload->>'mime' or a.size_bytes<>(p_payload->>'size')::bigint then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
     if a.state<>'pending' or a.created_at<now()-interval '15 minutes' then raise exception 'MEDIA_EXPIRED'; end if;
   else
     if exists(select 1 from public.product_images where id=item) then raise exception 'MEDIA_NOT_FOUND'; end if;
     if (select count(*) from admin_private.image_uploads where actor_id=actor and state in ('pending','processing','ready') and created_at>now()-interval '24 hours')>=20
      or (select coalesce(sum(2*size_bytes+coalesce(display_size,2097152)),0) from admin_private.image_uploads where purged_at is null)+2*(p_payload->>'size')::bigint+2097152>838860800 then raise exception 'MEDIA_QUOTA'; end if;
     insert into admin_private.image_uploads(id,actor_id,product_id,mime,size_bytes) values(item,actor,product,p_payload->>'mime',(p_payload->>'size')::bigint) returning * into a;
     insert into admin_private.audit_events(actor_id,action,entity_id) values(actor,'images.reserve',item);
   end if;
 else
   select * into a from admin_private.image_uploads where id=item for update;
   if not found or a.actor_id<>actor then raise exception 'MEDIA_NOT_FOUND'; end if;
   if p_operation='display' then
     if a.state not in ('ready','attached') or (a.state='attached' and not exists(select 1 from public.product_images i where i.id=a.id and i.deleted_at is null)) then raise exception 'MEDIA_NOT_FOUND'; end if;
   elsif p_operation='claim' then
     if a.product_id is distinct from product or a.state='cancelled' then raise exception 'MEDIA_NOT_FOUND'; end if;
     if a.state in ('ready','attached') then return to_jsonb(a); end if;
     if a.created_at<now()-interval '15 minutes' then raise exception 'MEDIA_EXPIRED'; end if;
     if a.state='processing' and a.lease_until>now() then raise exception 'MEDIA_BUSY'; end if;
     update admin_private.image_uploads set state='processing',lease_id=(p_payload->>'leaseId')::uuid,lease_until=now()+interval '2 minutes' where id=item returning * into a;
   elsif p_operation='complete' then
     if a.state<>'processing' or a.lease_id is distinct from (p_payload->>'leaseId')::uuid or a.product_id is distinct from product then raise exception 'MEDIA_BUSY'; end if;
     if p_payload->>'originalSha' is null or p_payload->>'displaySha' is null or (p_payload->>'displaySize')::integer is null or (p_payload->>'width')::integer is null or (p_payload->>'height')::integer is null then raise exception 'MEDIA_INVALID'; end if;
     update admin_private.image_uploads set state='ready',original_sha=p_payload->>'originalSha',display_sha=p_payload->>'displaySha',display_size=(p_payload->>'displaySize')::integer,width=(p_payload->>'width')::integer,height=(p_payload->>'height')::integer,lease_until=null where id=item returning * into a;
     insert into admin_private.audit_events(actor_id,action,entity_id) values(actor,'images.complete',item);
   elsif p_operation='fail' then
     if a.state='processing' and a.lease_id=(p_payload->>'leaseId')::uuid then update admin_private.image_uploads set state='pending',lease_until=null where id=item returning * into a; end if;
   else raise exception 'MEDIA_INVALID'; end if;
 end if;
 return to_jsonb(a);
end $$;

create or replace function public.teashop_admin_catalog_save(p_token_hash text,p_kind text,p_command jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare actor uuid; e jsonb:=p_command->'entity'; item uuid:=(e->>'id')::uuid; cmd uuid:=(p_command->>'requestId')::uuid;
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
       measurement:=coalesce(m.unit,e->>'measurementUnit');
       if measurement is null then select min(v.unit) into measurement from public.product_variants v where v.product_id=item and not v.retired; end if;
       if measurement is null then measurement:='g'; end if;
       if measurement not in ('g','pcs') then raise exception 'MEDIA_INVALID'; end if;
       -- Legacy incompatible variants may remain unchanged, never silently converted.
       if exists(select 1 from jsonb_array_elements(e->'variants') v where v->>'unit'<>measurement and not exists(select 1 from public.product_variants old where old.id=(v->>'id')::uuid and old.product_id=item and old.unit=v->>'unit' and old.amount=(v->>'amount')::numeric and not old.retired)) then raise exception 'UNIT_MISMATCH'; end if;
     end if;
   elsif (select revision from public.products where id=item) is null or e->'categoryIds'<>old_categories then raise exception 'CATEGORY_UNAVAILABLE'; end if;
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
 result:=admin_private.catalog_save_legacy(p_token_hash,p_kind,jsonb_set(p_command,'{entity}',e-'imageIds'-'measurementUnit'-'images'-'catalogKey'));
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
   if measurement is not null then update public.products set measurement_unit=measurement where id=item; end if;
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

create function public.teashop_storage_purge(p_action text,p_ids uuid[] default '{}',p_backup_id uuid default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a admin_private.image_uploads%rowtype; item uuid; result jsonb;
begin
 perform pg_advisory_xact_lock(162026,19);
 if p_action not in ('plan','claim','done') or cardinality(p_ids)>100 then raise exception 'MEDIA_INVALID'; end if;
 if p_action<>'plan' then
   if p_backup_id is null then raise exception 'BACKUP_REQUIRED'; end if;
   foreach item in array p_ids loop
     select * into a from admin_private.image_uploads where id=item for update;
     if not found or a.purged_at is not null or exists(select 1 from public.product_images where id=item and deleted_at is null) then raise exception 'MEDIA_NOT_FOUND'; end if;
     if p_action='claim' then
       if not ((a.state in ('pending','processing','ready','cancelled') and a.created_at<now()-interval '24 hours') or (a.state='attached' and a.deleted_at<now()-interval '7 days') or (a.state='cancelled' and a.purge_backup_id is not null)) then raise exception 'MEDIA_BUSY'; end if;
       update admin_private.image_uploads set state='cancelled',purge_backup_id=p_backup_id,deleted_at=coalesce(deleted_at,now()) where id=item;
     else
       if a.state<>'cancelled' or a.purge_backup_id is distinct from p_backup_id then raise exception 'MEDIA_BUSY'; end if;
       update admin_private.image_uploads set purged_at=now() where id=item;
       insert into admin_private.audit_events(action,entity_id) values('images.purge',item);
     end if;
   end loop;
 end if;
 select coalesce(jsonb_agg(q.id order by q.id),'[]') into result from admin_private.image_uploads q
 where q.purged_at is null and not exists(select 1 from public.product_images i where i.id=q.id and i.deleted_at is null)
 and ((q.state in ('pending','processing','ready','cancelled') and q.created_at<now()-interval '24 hours') or (q.state='attached' and q.deleted_at<now()-interval '7 days') or (q.state='cancelled' and q.purge_backup_id is not null));
 return result;
end $$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='admin_private' and p.proname in ('category_map','catalog_product_legacy','catalog_read_legacy','catalog_save_legacy','catalog_product')) or (n.nspname='public' and p.proname in ('teashop_storage_purge','teashop_admin_media','teashop_admin_catalog_read','teashop_admin_catalog_save')) loop
 execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
-- A restrictive fence also protects these private buckets if a broad permissive policy exists.
do $$ begin
 if to_regclass('storage.objects') is not null then
 execute $policy$create policy teashop_media_no_client on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id not in ('teashop-quarantine','teashop-media')) with check(bucket_id not in ('teashop-quarantine','teashop-media'))$policy$;
 end if;
end $$;
commit;
