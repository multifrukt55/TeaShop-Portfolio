-- Пустой TeaShop Supabase. Нет seed, публичного каталога или создания заказов.
begin;
create schema admin_private;
revoke all on schema admin_private from public, anon, authenticated;
grant usage on schema admin_private to service_role;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  description text not null default '' check (length(description) <= 10000),
  status text not null default 'draft' check (status in ('draft','published','archived')),
  display_order integer not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.product_variants (
  id uuid primary key default gen_random_uuid(), product_id uuid not null references public.products on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 100),
  unit text not null check (unit in ('g','pcs')), amount numeric(12,3) not null check (amount > 0),
  check (unit <> 'pcs' or amount = trunc(amount)),
  price_minor bigint not null check (price_minor between 0 and 9007199254740991),
  currency text not null default 'BYN' check (currency = 'BYN'), available boolean not null default false,
  display_order integer not null default 0, unique (product_id, id), unique (product_id, unit, amount)
);
create table public.categories (
  id uuid primary key default gen_random_uuid(), name text not null check (length(btrim(name)) between 1 and 100),
  status text not null default 'draft' check (status in ('draft','published','archived')), display_order integer not null default 0
);
create table public.locations (
  id uuid primary key default gen_random_uuid(), name text not null check (length(btrim(name)) between 1 and 100),
  status text not null default 'draft' check (status in ('draft','published','archived')), display_order integer not null default 0
);
create table public.product_categories (
  product_id uuid not null references public.products on delete cascade,
  category_id uuid not null references public.categories on delete restrict, primary key (product_id, category_id)
);
create index product_categories_category on public.product_categories (category_id, product_id);
create table public.product_locations (
  product_id uuid not null references public.products on delete cascade,
  location_id uuid not null references public.locations on delete restrict, primary key (product_id, location_id)
);
create index product_locations_location on public.product_locations (location_id, product_id);
create table public.location_categories (
  location_id uuid not null references public.locations on delete cascade,
  category_id uuid not null references public.categories on delete restrict, primary key (location_id, category_id)
);
create index location_categories_category on public.location_categories (category_id, location_id);
create index products_listing on public.products (status, display_order, id);

create table public.product_images (
  id uuid primary key default gen_random_uuid(), product_id uuid not null references public.products on delete restrict,
  display_order integer not null default 0, is_primary boolean not null default false, display_version_id uuid
);
create index product_images_product on public.product_images (product_id);
create unique index product_images_primary on public.product_images (product_id) where is_primary;
create table public.image_versions (
  id uuid primary key default gen_random_uuid(), image_id uuid not null references public.product_images on delete restrict,
  version integer not null check (version > 0), kind text not null check (kind in ('original','processed')),
  bucket text not null check (length(bucket) between 1 and 100), object_key text not null check (length(object_key) between 1 and 500),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'), mime text not null check (mime in ('image/jpeg','image/png','image/webp')),
  size_bytes bigint not null check (size_bytes between 1 and 20971520),
  approval text not null default 'pending' check (approval in ('pending','approved','rejected')),
  approved_at timestamptz, created_at timestamptz not null default now(),
  check ((approval = 'approved') = (approved_at is not null)),
  unique (image_id, version), unique (image_id, id), unique (bucket, object_key)
);
create unique index image_one_original on public.image_versions (image_id) where kind = 'original';
alter table public.product_images add constraint display_same_image foreign key (id, display_version_id)
  references public.image_versions (image_id, id) deferrable initially deferred;
create index product_images_display on public.product_images (display_version_id);
create function admin_private.protect_image() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'IMAGE_HISTORY_IMMUTABLE'; end if;
  if row(new.image_id,new.version,new.kind,new.bucket,new.object_key,new.sha256,new.mime,new.size_bytes,new.created_at)
    is distinct from row(old.image_id,old.version,old.kind,old.bucket,old.object_key,old.sha256,old.mime,old.size_bytes,old.created_at)
    then raise exception 'IMAGE_BYTES_IMMUTABLE'; end if;
  if new.approval <> 'approved' and exists (select 1 from public.product_images where display_version_id = old.id)
    then raise exception 'DISPLAY_REQUIRES_APPROVAL'; end if;
  return new;
end $$;
create trigger preserve_image_history before update or delete on public.image_versions for each row execute function admin_private.protect_image();
create function admin_private.check_display_image() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.display_version_id is not null and not exists (select 1 from public.image_versions v where v.id=new.display_version_id and v.image_id=new.id and v.approval='approved')
    then raise exception 'DISPLAY_REQUIRES_APPROVAL'; end if;
  return new;
end $$;
create trigger approved_display before insert or update on public.product_images for each row execute function admin_private.check_display_image();

create table public.news (
  id uuid primary key default gen_random_uuid(), title text not null check (length(btrim(title)) between 1 and 200),
  body text not null default '' check (length(body) <= 20000),
  status text not null default 'draft' check (status in ('draft','published','archived')),
  display_order integer not null default 0, created_at timestamptz not null default now()
);
create table public.store_configuration (
  singleton boolean primary key default true check (singleton), name text not null check (length(btrim(name)) between 1 and 100),
  currency text not null default 'BYN' check (currency='BYN'), settings jsonb not null default '{}' check (jsonb_typeof(settings)='object')
);
-- Только структура следующего этапа. API создания заказов отсутствует.
create table public.orders (
  id uuid primary key default gen_random_uuid(), customer_auth_user_id uuid references auth.users on delete set null,
  customer_telegram_id bigint check (customer_telegram_id between 1 and 9007199254740991),
  status text not null default 'new' check (status in ('new','confirmed','completed','cancelled')),
  currency text not null default 'BYN' check (currency='BYN'), subtotal_minor bigint not null check (subtotal_minor between 0 and 9007199254740991),
  method text not null check (method in ('delivery','pickup')),
  idempotency_key uuid not null unique, created_at timestamptz not null default now()
);
create index orders_customer on public.orders (customer_auth_user_id, created_at);
create table public.order_items (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders on delete restrict,
  product_id uuid references public.products on delete set null, variant_id uuid references public.product_variants on delete set null,
  product_name text not null check (length(btrim(product_name)) between 1 and 200), variant_name text not null check (length(btrim(variant_name)) between 1 and 100),
  unit text not null check (unit in ('g','pcs')), amount numeric(12,3) not null check (amount>0),
  price_minor bigint not null check (price_minor between 0 and 9007199254740991), quantity integer not null check (quantity between 1 and 1000000),
  line_total_minor bigint generated always as (price_minor * quantity) stored check (line_total_minor between 0 and 9007199254740991)
);
create index order_items_order on public.order_items (order_id);
create index order_items_product on public.order_items (product_id);
create index order_items_variant on public.order_items (variant_id);
create function admin_private.protect_order_snapshot() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op='DELETE' then raise exception 'ORDER_SNAPSHOT_IMMUTABLE'; end if;
  if row(new.order_id,new.product_name,new.variant_name,new.unit,new.amount,new.price_minor,new.quantity)
    is distinct from row(old.order_id,old.product_name,old.variant_name,old.unit,old.amount,old.price_minor,old.quantity)
    then raise exception 'ORDER_SNAPSHOT_IMMUTABLE'; end if;
  return new;
end $$;
create trigger immutable_order_items before update or delete on public.order_items for each row execute function admin_private.protect_order_snapshot();

create table admin_private.admin_users (
  id uuid primary key default gen_random_uuid(), role text not null default 'owner' check (role='owner'), active boolean not null default true,
  telegram_id bigint unique check (telegram_id between 1 and 9007199254740991),
  auth_user_id uuid unique references auth.users on delete set null, created_at timestamptz not null default now()
);
create unique index single_active_owner on admin_private.admin_users (role) where active;
create table admin_private.admin_sessions (
  id uuid primary key default gen_random_uuid(), token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  admin_id uuid not null references admin_private.admin_users on delete restrict,
  kind text not null check (kind in ('telegram','browser')), subject text not null,
  created_at timestamptz not null default now(), expires_at timestamptz not null default (now()+interval '8 hours'), revoked_at timestamptz,
  check (expires_at > created_at and expires_at <= created_at+interval '8 hours')
);
create index admin_sessions_admin on admin_private.admin_sessions (admin_id);
create function admin_private.protect_session() returns trigger language plpgsql set search_path='' as $$
begin
  if row(new.id,new.token_hash,new.admin_id,new.kind,new.subject,new.created_at,new.expires_at)
    is distinct from row(old.id,old.token_hash,old.admin_id,old.kind,old.subject,old.created_at,old.expires_at)
    then raise exception 'SESSION_IMMUTABLE'; end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then raise exception 'SESSION_REVOKED'; end if;
  return new;
end $$;
create trigger immutable_sessions before update on admin_private.admin_sessions for each row execute function admin_private.protect_session();
create table admin_private.login_replays (fingerprint text primary key, expires_at timestamptz not null);
create index login_replays_expiry on admin_private.login_replays (expires_at);
create table admin_private.auth_challenges (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'), email_hash text not null,
  expires_at timestamptz not null default (now()+interval '10 minutes'), attempts integer not null default 0 check (attempts between 0 and 5), used boolean not null default false
);
create index auth_challenges_expiry on admin_private.auth_challenges (expires_at);
create table admin_private.auth_rate_limits (key text primary key, window_start timestamptz not null, hits integer not null check(hits>0));
create index auth_rate_limits_expiry on admin_private.auth_rate_limits (window_start);
create table admin_private.audit_events (
  id uuid primary key default gen_random_uuid(), actor_id uuid references admin_private.admin_users on delete restrict,
  action text not null check (action in ('owner.bootstrap','session.telegram','session.browser','session.logout')),
  created_at timestamptz not null default now()
);
create index audit_events_actor on admin_private.audit_events (actor_id, created_at);

-- Два барьера: нет GRANT клиентам и RLS без разрешающих политик.
do $$ declare r record; begin
  for r in select schemaname, tablename from pg_tables where schemaname='admin_private' or
    (schemaname='public' and tablename in ('products','product_variants','categories','locations','product_categories','product_locations','location_categories','product_images','image_versions','news','store_configuration','orders','order_items')) loop
    execute format('alter table %I.%I enable row level security',r.schemaname,r.tablename);
    execute format('alter table %I.%I force row level security',r.schemaname,r.tablename);
    execute format('revoke all on table %I.%I from public, anon, authenticated',r.schemaname,r.tablename);
    execute format('grant select,insert,update,delete on table %I.%I to service_role',r.schemaname,r.tablename);
  end loop;
end $$;
revoke all on all functions in schema admin_private from public, anon, authenticated;
grant execute on all functions in schema admin_private to service_role;
commit;
