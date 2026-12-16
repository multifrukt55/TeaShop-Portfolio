-- Local proposal: grouped/filterable owner catalog. SQL1–6 are immutable.
begin;
create or replace function public.teashop_admin_catalog_read(p_token_hash text,p_query jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; needle text:=coalesce(p_query->>'search',''); state text:=coalesce(p_query->>'status','all'); skip integer:=coalesce((p_query->>'offset')::integer,0);
 item uuid:=(p_query->>'id')::uuid; category uuid:=(p_query->>'categoryId')::uuid; location uuid:=(p_query->>'locationId')::uuid;
 grouped boolean:=coalesce(p_query->>'view'='locations',false);
begin
 if public.teashop_admin_session_get(p_token_hash) is null then raise exception 'ADMIN_SESSION_REQUIRED'; end if;
 if length(needle)>100 or skip<0 or skip>1000000 or state not in ('all','draft','published','archived','unpublished') then raise exception 'CATALOG_INVALID'; end if;
 with matched as materialized (
   select p.id,p.display_order,case when exists(select 1 from public.product_categories pc where pc.product_id=p.id)
     then coalesce(location,(select l.id from public.product_locations pl join public.locations l on l.id=pl.location_id where pl.product_id=p.id order by l.id limit 1)) end group_id
   from public.products p
   where (item is null or p.id=item) and (state='all' or (state='unpublished' and p.status in ('draft','archived')) or p.status=state)
   and position(lower(needle) in lower(p.name))>0
   and (category is null or exists(select 1 from public.product_categories pc where pc.product_id=p.id and pc.category_id=category))
   and (location is null or exists(select 1 from public.product_locations pl where pl.product_id=p.id and pl.location_id=location))
 ), page as (
   select p.id,p.display_order,case when grouped then p.group_id end sort_group,l.display_order location_order,l.name location_name
   from matched p left join public.locations l on grouped and l.id=p.group_id
   order by l.display_order nulls last,l.name collate "C" nulls last,sort_group,p.display_order,p.id limit 30 offset skip
 )
 select jsonb_build_object('products',coalesce((select jsonb_agg(admin_private.catalog_product(id) order by location_order nulls last,location_name collate "C" nulls last,sort_group,display_order,id) from page),'[]'),
 'total',(select count(*) from matched),
 'list',jsonb_build_object('version',1,'groups',coalesce((select jsonb_agg(jsonb_build_object('locationId',coalesce(g.group_id::text,''),'total',g.n) order by g.group_id) from (select group_id,count(*) n from matched group by group_id) g),'[]')),
 'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'revision',c.revision,'name',c.name,'status',c.status,'displayOrder',c.display_order,'categoryIds','[]'::jsonb,'catalogKey',c.catalog_key) order by c.display_order,c.id) from public.categories c),'[]'),
 'locations',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'revision',l.revision,'name',l.name,'status',l.status,'displayOrder',l.display_order,'mapKey',l.map_key,'categoryIds',coalesce((select jsonb_agg(category_id order by category_id) from public.location_categories where location_id=l.id),'[]')) order by l.display_order,l.id) from public.locations l),'[]'),
 'editor',jsonb_build_object('version',1,'categoryBindings',coalesce((select jsonb_agg(jsonb_build_object('categoryId',c.id,'catalogKey',c.catalog_key,'locationId',l.id) order by c.id) from public.categories c join lateral admin_private.category_map(c.catalog_key) m on true join public.locations l on l.map_key=m.map_key),'[]')),
 'productUnits',jsonb_build_object('version',1),'drafts',jsonb_build_object('version',1),'media',jsonb_build_object('version',1)) into result;
 return result;
end $$;
revoke all on function public.teashop_admin_catalog_read(text,jsonb) from public,anon,authenticated;
grant execute on function public.teashop_admin_catalog_read(text,jsonb) to service_role;
commit;
