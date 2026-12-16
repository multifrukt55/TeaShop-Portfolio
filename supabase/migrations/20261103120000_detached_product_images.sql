-- Proposed SQL8. Apply after 20261103012000_admin_product_list.sql (SQL7).
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.product_images
  alter column product_id drop not null,
  add constraint detached_image_requires_deletion
    check (product_id is not null or deleted_at is not null);

commit;
