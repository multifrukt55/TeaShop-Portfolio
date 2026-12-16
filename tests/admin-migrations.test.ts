import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { adminDatabase } from './fixtures/admin-database.ts'

const folder = new URL('../supabase/migrations/', import.meta.url)
const foundation = '20261027230911_admin_foundation.sql'
const auth = '20261027231944_admin_auth_functions.sql'
const foundationHash = 'dd708f3fb2ef06cfd769c12472deb68b64a9f889a1c13f39f45c1e4bfac90d04'
const authHash = '314ba0e9d382f357966e314f1abc481831a0f3451c42a3f1a98e76cfe675edb7'
const products = '20261028211249_admin_products.sql'
const productsHash = '27685396f049f0bd9c933dfd8fa860e94681833f3fe7b5f42f43cb3972ac1337'
const inspection = new URL('../supabase/checks/admin_migration_state.sql', import.meta.url)

test('история согласована с облачной foundation: нет старых/дублирующихся версий, SQL обеих миграций неизменён', async () => {
  const files = (await readdir(folder)).filter((name) => name.endsWith('.sql')).sort()
  assert.deepEqual(files.slice(0,2),[foundation,auth])
  assert.deepEqual(files.slice(2),['20261028211249_admin_products.sql','20261029225310_admin_media_storage.sql','20261030212348_admin_editor_drafts.sql','20261031172601_product_measurement_units.sql','20261103012000_admin_product_list.sql','20261103120000_detached_product_images.sql'])
  assert.equal(new Set(files.map(name => name.split('_')[0])).size,files.length)
  assert.ok(files.every((name) => /^\d{14}_[a-z_]+\.sql$/.test(name)))
  assert.ok(auth.split('_')[0] > foundation.split('_')[0])
  for (const [file,hash] of [[foundation,foundationHash],[auth,authHash],[products,productsHash]]) {
    const sql = (await readFile(new URL(file,folder),'utf8')).replace(/\r\n/g,'\n')
    assert.equal(createHash('sha256').update(sql).digest('hex'),hash)
  }
})

test('поверх уже применённой foundation остаётся только auth: сохраняются OID/данные/RLS/GRANT, RPC закрыты', async () => {
  const { db } = await adminDatabase({throughVersion:'20261027230911'})
  try {
    // Модель облачной истории в локальной fixture, не подключение к Supabase и не запуск CLI push.
    await db.exec(`create schema supabase_migrations;
      create table supabase_migrations.schema_migrations(version text primary key,name text);
      insert into supabase_migrations.schema_migrations values('20261027230911','admin_foundation')`)
    const checkSql = await readFile(inspection,'utf8')
    const before = await db.exec(checkSql)
    assert.deepEqual(before[1].rows,[{version:'20261027230911',name:'admin_foundation'}])
    assert.equal(before[2].rows.length,19)
    assert.ok(before[2].rows.every((r) => r.rls && r.forced && r.service_crud && !r.client_access && !r.public_access))
    assert.equal(before[3].rows.length,4)
    assert.ok(before[3].rows.every((r) => r.invoker && r.empty_search_path && r.service_execute && !r.client_execute && !r.public_execute))
    assert.deepEqual(before[4].rows,[])
    assert.deepEqual(before[5].rows,[{anon_private_usage:false,authenticated_private_usage:false,service_private_usage:true}])
    const tables = `select c.oid,n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where c.relkind='r' and n.nspname in ('public','admin_private') order by c.oid`
    const originalOids = (await db.query(tables)).rows
    // Только локальный sentinel: миграция обязана сохранять уже существующие данные, даже если облако пустое.
    const originalProduct = (await db.query("insert into products(name) values('Local sentinel') returning id,name")).rows
    const applied = new Set((await db.query<{version:string}>('select version from supabase_migrations.schema_migrations')).rows.map((r) => r.version))
    const pending = (await readdir(folder)).filter((name) => name.endsWith('.sql') && name.split('_')[0] <= '20261027231944' && !applied.has(name.split('_')[0])).sort()
    assert.deepEqual(pending,[auth])
    await db.exec(await readFile(new URL(pending[0],folder),'utf8'))
    await db.exec("insert into supabase_migrations.schema_migrations values('20261027231944','admin_auth_functions')")
    const after = await db.exec(checkSql)
    assert.deepEqual(after[1].rows,[{version:'20261027230911',name:'admin_foundation'},{version:'20261027231944',name:'admin_auth_functions'}])
    assert.deepEqual(after[2].rows,before[2].rows)
    assert.equal(after[3].rows.filter((r) => r.schema==='public').length,9)
    assert.equal(after[3].rows.filter((r) => r.schema==='admin_private').length,5)
    assert.ok(after[3].rows.every((r) => r.invoker && r.empty_search_path && r.service_execute && !r.client_execute && !r.public_execute))
    assert.deepEqual(after[4].rows,[]);assert.deepEqual(after[5].rows,before[5].rows)
    assert.deepEqual((await db.query(tables)).rows,originalOids)
    assert.deepEqual((await db.query('select id,name from products')).rows,originalProduct)
    assert.deepEqual((await db.query('select * from admin_private.admin_users')).rows,[])
    assert.deepEqual((await db.query('select * from orders')).rows,[])
    assert.equal((await db.query<{owner:boolean}>("select public.teashop_admin_telegram_owner(101) as owner")).rows[0].owner,false)
    for (const role of ['anon','authenticated']) {
      await db.exec(`set role ${role}`)
      await assert.rejects(db.query('select public.teashop_admin_telegram_owner(101)'),/permission denied/)
      await db.exec('reset role')
    }
    // Оба файла SQL одноразовые; успех повторного push достигается историей, не IF NOT EXISTS/пересозданием.
    const known = new Set((await db.query<{version:string}>('select version from supabase_migrations.schema_migrations')).rows.map((r) => r.version))
    assert.deepEqual(pending.filter((name) => !known.has(name.split('_')[0])),[])
    // Read-only инспекция обнаруживает и column-level GRANT, и ошибочный PUBLIC EXECUTE.
    await db.exec('grant select(name) on public.products to anon; grant execute on function public.teashop_admin_telegram_owner(bigint) to public')
    const exposed = await db.exec(checkSql)
    assert.equal(exposed[2].rows.find((r) => r.schema==='public' && r.name==='products')?.client_access,true)
    const exposedRpc = exposed[3].rows.find((r) => r.name==='teashop_admin_telegram_owner')
    assert.equal(exposedRpc?.client_execute,true);assert.equal(exposedRpc?.public_execute,true)
  } finally {await db.close()}
})
