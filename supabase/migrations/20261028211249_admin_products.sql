-- Issue #19. Только после ревью/отдельного разрешения на облачное применение.
-- Никаких seed/изменений auth RPC; каталог остаётся закрыт клиентским ролям.
begin;
alter table public.products add column revision integer not null default 1 check (revision > 0);
alter table public.categories add column revision integer not null default 1 check (revision > 0);
alter table public.locations add column revision integer not null default 1 check (revision > 0);
alter table public.product_variants add column retired boolean not null default false check (not retired or not available);
alter table public.product_variants drop constraint product_variants_product_id_unit_amount_key;
create unique index product_variants_active_amount on public.product_variants(product_id,unit,amount) where not retired;
alter table admin_private.audit_events drop constraint audit_events_action_check;
alter table admin_private.audit_events add constraint audit_events_action_check check (action in
 ('owner.bootstrap','session.telegram','session.browser','session.logout','products.save','categories.save','locations.save'));
alter table admin_private.audit_events add column entity_id uuid;
alter table admin_private.audit_events add column revision integer;
create table admin_private.catalog_commands (
 request_id uuid primary key, actor_id uuid not null references admin_private.admin_users on delete restrict,
 kind text not null check (kind in ('products','categories','locations')), payload jsonb not null,
 result jsonb not null, created_at timestamptz not null default now()
);
alter table admin_private.catalog_commands enable row level security;
alter table admin_private.catalog_commands force row level security;
revoke all on admin_private.catalog_commands from public,anon,authenticated;
grant select,insert on admin_private.catalog_commands to service_role;

create function admin_private.catalog_product(p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',p.id,'name',p.name,'description',p.description,'status',p.status,'displayOrder',p.display_order,'revision',p.revision,
 'categoryIds',coalesce((select jsonb_agg(category_id order by category_id) from public.product_categories where product_id=p.id),'[]'),
 'locationIds',coalesce((select jsonb_agg(location_id order by location_id) from public.product_locations where product_id=p.id),'[]'),
 'variants',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'unit',v.unit,'amount',v.amount,'priceMinor',v.price_minor,'available',v.available,'displayOrder',v.display_order) order by v.display_order,v.id)
 from public.product_variants v where v.product_id=p.id and not v.retired),'[]')) from public.products p where p.id=p_id;
$$;
create function public.teashop_admin_catalog_read(p_token_hash text,p_query jsonb) returns jsonb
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

create function public.teashop_admin_catalog_save(p_token_hash text,p_kind text,p_command jsonb) returns jsonb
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
revoke all on function admin_private.catalog_product(uuid) from public,anon,authenticated;
revoke all on function public.teashop_admin_catalog_read(text,jsonb) from public,anon,authenticated;
revoke all on function public.teashop_admin_catalog_save(text,text,jsonb) from public,anon,authenticated;
grant execute on function admin_private.catalog_product(uuid) to service_role;
grant execute on function public.teashop_admin_catalog_read(text,jsonb) to service_role;
grant execute on function public.teashop_admin_catalog_save(text,text,jsonb) to service_role;
commit;
