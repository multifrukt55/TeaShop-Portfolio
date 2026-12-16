-- Local test fixture. Loaded into isolated test databases.
begin;
select pg_advisory_xact_lock(162026,19);
do $plan$
declare row record; location uuid;
begin
 for row in select * from (values
('a7032026-1103-5000-8000-000000000001','puer','Пуэр','b7032026-1103-5000-8000-000000000001','puer-island','Остров пуэра',0),
('a7032026-1103-5000-8000-000000000002','oolong','Улун','b7032026-1103-5000-8000-000000000002','oolong-valley','Долина улунов',1),
('a7032026-1103-5000-8000-000000000003','gaba','Габба','b7032026-1103-5000-8000-000000000003','gaba-city','Город габбы',2),
('a7032026-1103-5000-8000-000000000004','green','Зелёный чай','b7032026-1103-5000-8000-000000000004','green-gardens','Сады зелёного чая',3),
('a7032026-1103-5000-8000-000000000005','red','Красный и чёрный чай','b7032026-1103-5000-8000-000000000005','red-mountains','Красные горы',4),
('a7032026-1103-5000-8000-000000000006','white','Белый чай','b7032026-1103-5000-8000-000000000006','white-peaks','Белые вершины',5),
('a7032026-1103-5000-8000-000000000007','yellow','Жёлтый чай','b7032026-1103-5000-8000-000000000007','yellow-ravine','Жёлтый туманный овраг',6),
('a7032026-1103-5000-8000-000000000008','herbal','Травяные напитки','b7032026-1103-5000-8000-000000000008','herbal-fields','Травяные просторы',7),
('a7032026-1103-5000-8000-000000000009','teaware','Посуда','b7032026-1103-5000-8000-000000000009','teaware-shop','Посудная лавка',8),
('a7032026-1103-5000-8000-000000000010','other','Другое','b7032026-1103-5000-8000-000000000010','treasury','Чайная сокровищница',9)
 ) v(id,key,name,location_id,map_key,location_name,sort) loop
   if exists(select 1 from public.categories c where c.id=row.id::uuid and (c.catalog_key is distinct from row.key or c.name<>row.name or c.status<>'published')) then raise exception 'FIXED_CATEGORY_REVIEW_REQUIRED'; end if;
   select id into location from public.locations where map_key=row.map_key;
   if location is null then
     if exists(select 1 from public.locations where id=row.location_id::uuid) then raise exception 'FIXED_LOCATION_REVIEW_REQUIRED'; end if;
     insert into public.locations(id,name,status,display_order,map_key) values(row.location_id::uuid,row.location_name,'published',row.sort,row.map_key) returning id into location;
   else
     update public.locations set status='published',revision=revision+1 where id=location and status<>'published';
   end if;
   if exists(select 1 from public.location_categories where category_id=row.id::uuid and location_id<>location) then raise exception 'FIXED_BINDING_REVIEW_REQUIRED'; end if;
   insert into public.categories(id,name,status,display_order,catalog_key) values(row.id::uuid,row.name,'published',row.sort,row.key) on conflict(id) do nothing;
   insert into public.location_categories(location_id,category_id) values(location,row.id::uuid) on conflict do nothing;
 end loop;
end $plan$;
commit;
