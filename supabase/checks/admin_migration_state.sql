-- Только инспекция до/после admin_auth_functions; не выполняет RPC, DDL или изменение истории.
begin transaction read only;

select version, name from supabase_migrations.schema_migrations order by version;

-- Ожидаются ровно 19 строк: rls/forced/service_crud=true, client_access/public_access=false.
select n.nspname as schema, c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
  exists (
    select 1 from (values ('anon'), ('authenticated')) roles(role)
    where has_table_privilege(role,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_any_column_privilege(role,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
  ) as client_access,
  exists (select 1 from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl where acl.grantee=0) as public_access,
  (has_table_privilege('service_role',c.oid,'SELECT') and has_table_privilege('service_role',c.oid,'INSERT')
   and has_table_privilege('service_role',c.oid,'UPDATE') and has_table_privilege('service_role',c.oid,'DELETE')) as service_crud
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind='r' and n.nspname in ('public','admin_private') order by n.nspname,c.relname;

-- До применения: 0 public RPC и 4 private trigger helpers. После: 9 public RPC и 5 private helpers.
-- Во всех строках invoker/empty_search_path/service_execute=true, client_execute/public_execute=false.
select n.nspname as schema,p.proname as name,not p.prosecdef as invoker,
  coalesce(p.proconfig @> array['search_path=""'],false) as empty_search_path,
  (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE')) as client_execute,
  exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl where acl.grantee=0) as public_execute,
  has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where (n.nspname='public' and p.proname like 'teashop_admin_%') or n.nspname='admin_private'
order by n.nspname,p.proname;

-- Ожидаются 0 разрешающих политик: INFO rls_enabled_no_policy соответствует deny-all.
select schemaname,tablename,policyname,permissive,roles from pg_policies
where schemaname in ('public','admin_private') order by schemaname,tablename,policyname;

select has_schema_privilege('anon','admin_private','USAGE') as anon_private_usage,
       has_schema_privilege('authenticated','admin_private','USAGE') as authenticated_private_usage,
       has_schema_privilege('service_role','admin_private','USAGE') as service_private_usage;

commit;
