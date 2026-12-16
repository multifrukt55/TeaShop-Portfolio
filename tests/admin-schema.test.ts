import test from 'node:test'
import assert from 'node:assert/strict'
import { adminDatabase } from './fixtures/admin-database.ts'

test('миграции воспроизводятся на пустом PostgreSQL, все таблицы защищены RLS, RPC закрыты клиентам', async () => {
  const { db } = await adminDatabase()
  try {
    const tables = await db.query<{ schema: string; name: string; rls: boolean; forced: boolean }>(`select n.nspname as schema,c.relname as name,c.relrowsecurity as rls,c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','admin_private')`)
    assert.equal(tables.rows.length, 20)
    assert.ok(tables.rows.every((r) => r.rls && r.forced))
    const permissions = await db.query<{ allowed: boolean }>(`select has_function_privilege(role,p.oid,'execute') as allowed
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join (values ('anon'),('authenticated')) roles(role)
      where n.nspname='public' and p.proname like 'teashop_admin_%'`)
    assert.ok(permissions.rows.length >= 16)
    assert.ok(permissions.rows.every((r) => !r.allowed))
    await db.exec(`insert into products(name) values('Private draft')`)
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`)
      for (const table of tables.rows) await assert.rejects(db.query(`select * from ${table.schema}.${table.name}`), /permission denied/)
      await assert.rejects(db.query('select * from public.products'), /permission denied/)
      await assert.rejects(db.query('select * from admin_private.admin_users'), /permission denied/)
      await assert.rejects(db.query("select public.teashop_admin_session_get('x')"), /permission denied/)
      await assert.rejects(db.query('select public.teashop_admin_bootstrap_owner(123,null)'), /permission denied/)
      await db.exec('reset role')
      // Даже ошибочный GRANT не открывает данные: независимая проверка RLS.
      await db.exec(`grant select,insert,update,delete on public.products to ${role}; set role ${role}`)
      assert.deepEqual((await db.query('select * from products')).rows, [])
      await assert.rejects(db.query("insert into products(name) values('Attack')"), /row-level security/)
      assert.equal((await db.query("update products set name='Attack' returning id")).rows.length, 0)
      assert.equal((await db.query('delete from products returning id')).rows.length, 0)
      await db.exec(`reset role; revoke all on public.products from ${role}`)
    }
    await db.exec('set role service_role')
    assert.equal((await db.query('select * from products')).rows.length, 1)
  } finally { await db.close() }
})

test('ограничения цен/фасовок/связей/статусов и неизменяемые снимки заказа', async () => {
  const { db } = await adminDatabase()
  try {
    const product = (await db.query<{id: string}>("insert into products(name) values('Tea') returning id")).rows[0].id
    for (const price of [-1, '1.5', '9007199254740992']) await assert.rejects(db.query("insert into product_variants(product_id,name,unit,amount,price_minor) values($1,'50 g','g',50,$2)", [product, price]))
    await assert.rejects(db.query("insert into product_variants(product_id,name,unit,amount,price_minor) values($1,'Half cup','pcs',0.5,10)", [product]), /check constraint/)
    const variant = (await db.query<{id: string}>("insert into product_variants(product_id,name,unit,amount,price_minor) values($1,'50 g','g',50,3500) returning id", [product])).rows[0].id
    await assert.rejects(db.query("insert into product_variants(product_id,name,unit,amount,price_minor) values($1,'Again','g',50,10)", [product]), /unique/)
    await assert.rejects(db.query("update products set status='visible'"), /check constraint/)
    const order = (await db.query<{id: string}>("insert into orders(subtotal_minor,method,idempotency_key) values(7000,'pickup',gen_random_uuid()) returning id")).rows[0].id
    await db.query("insert into order_items(order_id,product_id,variant_id,product_name,variant_name,unit,amount,price_minor,quantity) values($1,$2,$3,'Tea snapshot','50 g','g',50,3500,2)", [order,product,variant])
    await db.query("update products set name='Renamed',status='archived' where id=$1", [product])
    assert.deepEqual((await db.query('select product_name,line_total_minor from order_items')).rows, [{product_name:'Tea snapshot',line_total_minor:7000}])
    await assert.rejects(db.query('update order_items set price_minor=1'), /ORDER_SNAPSHOT_IMMUTABLE/)
    await assert.rejects(db.query('delete from order_items'), /ORDER_SNAPSHOT_IMMUTABLE/)
  } finally { await db.close() }
})

test('история изображений не перезаписывается, display требует approved-версию того же изображения', async () => {
  const { db } = await adminDatabase()
  try {
    const p = (await db.query<{id: string}>("insert into products(name) values('Tea') returning id")).rows[0].id
    const image = (await db.query<{id: string}>('insert into product_images(product_id) values($1) returning id',[p])).rows[0].id
    const version = (await db.query<{id: string}>("insert into image_versions(image_id,version,kind,bucket,object_key,sha256,mime,size_bytes) values($1,1,'original','private','original.jpg',$2,'image/jpeg',100) returning id",[image,'a'.repeat(64)])).rows[0].id
    await assert.rejects(db.query('update product_images set display_version_id=$1 where id=$2',[version,image]), /DISPLAY_REQUIRES_APPROVAL/)
    await db.query("update image_versions set approval='approved',approved_at=now() where id=$1",[version])
    await db.query('update product_images set display_version_id=$1 where id=$2',[version,image])
    await assert.rejects(db.query("update image_versions set object_key='replaced'"), /IMAGE_BYTES_IMMUTABLE/)
    await assert.rejects(db.query('delete from image_versions'), /IMAGE_HISTORY_IMMUTABLE/)
    await assert.rejects(db.query("update image_versions set approval='rejected',approved_at=null"), /DISPLAY_REQUIRES_APPROVAL/)
  } finally { await db.close() }
})
