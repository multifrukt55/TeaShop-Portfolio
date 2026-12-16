import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { adminDatabase } from './fixtures/admin-database.ts'
import { validateCommand, type CatalogPage, type ProductInput } from '../src/domain/admin-catalog.ts'
import { initialTaxonomy, planInitialTaxonomy } from '../src/config/initial-taxonomy.ts'
import { selectMeasurementUnit, selectProductCategory } from '../src/app/admin-product-editor.ts'

const draft = (): ProductInput => ({ id: randomUUID(), revision: 0, name: 'Неполный черновик', description: 'Текст остаётся', status: 'draft', displayOrder: 0, categoryIds: [], locationIds: [], variants: [], imageIds: [], measurementUnit: 'g' })
async function setup() {
  const s = await adminDatabase({ media: true }), hash = 'a'.repeat(64)
  await s.rpc('teashop_admin_bootstrap_owner', [101, null]); await s.repository.telegram('101', 'local-editor-drafts', hash)
  const read = () => s.rpc<CatalogPage>('teashop_admin_catalog_read', [hash, {}])
  return { ...s, hash, read }
}
test('drafts: empty-category/variants/photos draft saves and reopens; publication still rejects it', async () => {
  const s = await setup()
  try {
    assert.equal((await s.read()).drafts?.version, 1)
    const command = validateCommand('products', { requestId: randomUUID(), entity: draft() })
    const saved = await s.repository.catalog!.save(s.hash, 'products', command) as ProductInput
    assert.equal(saved.status, 'draft'); assert.equal(saved.name, command.entity.name)
    const page = await s.read(); assert.equal(page.products[0].description, 'Текст остаётся'); assert.deepEqual(page.products[0].categoryIds, []); assert.deepEqual(page.products[0].variants, [])
    const repeat = await s.repository.catalog!.save(s.hash, 'products', command); assert.deepEqual(repeat, saved)
    await assert.rejects(s.rpc('teashop_admin_catalog_save', [s.hash, 'products', { requestId: randomUUID(), entity: { ...page.products[0], status: 'published' } }]))
    assert.equal((await s.read()).products[0].status, 'draft')
    assert.equal((await s.db.query<{ n: number }>('select count(*)::int n from products')).rows[0].n, 1)
    const client = await s.db.query<{ allowed: boolean }>("select has_function_privilege('anon','public.teashop_admin_catalog_save(text,text,jsonb)','execute') as allowed")
    assert.equal(client.rows[0].allowed, false)
    await assert.rejects(s.rpc('teashop_admin_catalog_save', ['bad', 'products', { requestId: randomUUID(), entity: draft() }]))
  } finally { await s.db.close() }
})
test('taxonomy plan: ten prepared categories and ten locations, idempotent through existing owner RPC', async () => {
  const s = await setup()
  try {
    assert.equal(initialTaxonomy.length, 10); assert.equal(new Set(initialTaxonomy.map(row => row.mapKey)).size, 10)
    const rows = planInitialTaxonomy(await s.read()); assert.equal(rows.length, 10)
    for (const [index,row] of rows.entries()) {
      const command = { requestId: randomUUID(), entity: { id: randomUUID(), revision: 0, categoryIds: [], status: 'published', ...row } }
      const saved = await s.rpc('teashop_admin_catalog_save', [s.hash, 'categories', command])
      assert.deepEqual(await s.rpc('teashop_admin_catalog_save', [s.hash, 'categories', command]), saved)
      if (index === 2) assert.equal(planInitialTaxonomy(await s.read()).length, 7)
    }
    let page = await s.read(); assert.equal(page.categories.length, 10); assert.equal(page.locations.length, 10); assert.equal(page.products.length, 0)
    assert.deepEqual(planInitialTaxonomy(page), [])
    const other = page.categories.find(row => row.catalogKey === 'other')!, binding = page.editor!.categoryBindings.find(row => row.categoryId === other.id)!
    assert.equal(page.locations.find(row => row.id === binding.locationId)?.name, 'Чайная сокровищница')
    const cat = page.categories[0]; await s.rpc('teashop_admin_catalog_save', [s.hash, 'categories', { requestId: randomUUID(), entity: { ...cat, name: 'Имя владельца' } }]);page = await s.read()
    assert.deepEqual(planInitialTaxonomy(page), []); assert.equal(page.categories.find(row => row.id === cat.id)?.name, 'Имя владельца')
    assert.equal((await s.db.query<{ n: number }>('select count(*)::int n from admin_private.admin_users')).rows[0].n, 1)
    assert.equal((await s.db.query<{ n: number }>('select count(*)::int n from admin_private.admin_sessions')).rows[0].n, 1)
  } finally { await s.db.close() }
})
test('measurement regression: saved empty g → pcs variant → Other → save/reopen keeps unit, ID and price', async () => {
  const s = await setup()
  try {
    const save = (entity: ProductInput) => s.rpc<ProductInput>('teashop_admin_catalog_save', [s.hash, 'products', { requestId: randomUUID(), entity }])
    let product = await save(draft())
    await s.rpc('teashop_admin_catalog_save', [s.hash, 'categories', { requestId: randomUUID(), entity: { id: randomUUID(), revision: 0, name: 'Другое', catalogKey: 'other', status: 'published', displayOrder: 0, categoryIds: [] } }])
    const page = await s.read(), category = page.categories[0]
    product = selectMeasurementUnit(product, 'pcs')
    const variant = { id: randomUUID(), name: '2 шт.', unit: 'pcs' as const, amount: 2, priceMinor: 2345, available: true, displayOrder: 0 }
    product = selectProductCategory(page, { ...product, variants: [variant] }, category.id)
    product = await save(product); assert.equal(product.measurementUnit, 'pcs')
    product = await save({ ...product, categoryIds: [], locationIds: [] })
    product = await save(selectProductCategory(page, product, category.id))
    const reopened = (await s.read()).products.find(row => row.id === product.id)!
    assert.equal(reopened.measurementUnit, 'pcs'); assert.deepEqual(reopened.variants, [variant])
  } finally { await s.db.close() }
})
test('taxonomy plan: ambiguous existing data stops, never silently replaces IDs or adds mock choices', () => {
  const page: CatalogPage = { categories: [], locations: [], products: [], total: 0, editor: { version: 1, categoryBindings: [] }, media: { version: 1 } }
  const row = { id: randomUUID(), revision: 1, name: 'Старое имя', status: 'draft' as const, displayOrder: 0, categoryIds: [] }
  assert.throws(() => planInitialTaxonomy({ ...page, categories: [row] }), /REVIEW_REQUIRED/)
  assert.throws(() => planInitialTaxonomy({ ...page, categories: [{ ...row, catalogKey: 'puer' }, { ...row, id: randomUUID(), catalogKey: 'puer' }] }), /REVIEW_REQUIRED/)
  assert.throws(() => planInitialTaxonomy({ ...page, locations: [{ ...row, mapKey: 'oolong-valley' }] }), /PUBLICATION_REVIEW_REQUIRED/)
  assert.throws(() => planInitialTaxonomy({ ...page, locations: [row] }), /LOCATION_REVIEW_REQUIRED/)
})
test('taxonomy plan: existing published location keeps ID, owner name, order and status', async () => {
  const s = await setup(), id = randomUUID()
  try {
    await s.db.query("insert into public.locations(id,name,status,display_order,map_key) values($1,'Имя владельца','published',17,'oolong-valley')", [id])
    const before = (await s.db.query('select * from public.locations where id=$1', [id])).rows
    for (const row of planInitialTaxonomy(await s.read())) await s.rpc('teashop_admin_catalog_save', [s.hash, 'categories', { requestId: randomUUID(), entity: { id: randomUUID(), revision: 0, categoryIds: [], status: 'published', ...row } }])
    assert.deepEqual((await s.db.query('select * from public.locations where id=$1', [id])).rows, before)
    const page = await s.read(); assert.equal(page.locations.length, 10); assert.equal(page.products.length, 0); assert.deepEqual(planInitialTaxonomy(page), [])
  } finally { await s.db.close() }
})
test('draft migration upgrade: existing owner/session/pending/ready/product/variant data and Auth RPC survive', async () => {
  const s = await adminDatabase({ media: true, throughVersion: '20261029225310' }), hash = 'b'.repeat(64)
  try {
    await s.rpc('teashop_admin_bootstrap_owner', [101, null]); await s.repository.telegram('101', 'upgrade-local', hash)
    const cat = await s.rpc<{ id: string }>('teashop_admin_catalog_save', [hash, 'categories', { requestId: randomUUID(), entity: { id: randomUUID(), revision: 0, name: 'Улун', status: 'published', categoryIds: [], displayOrder: 0, catalogKey: 'oolong' } }])
    const page = await s.rpc<CatalogPage>('teashop_admin_catalog_read', [hash, {}])
    const variant = { id: randomUUID(), name: '357 г', unit: 'g', amount: 357, priceMinor: 2345, available: true, displayOrder: 0 }
    const saved = await s.rpc<ProductInput>('teashop_admin_catalog_save', [hash, 'products', { requestId: randomUUID(), entity: { ...draft(), status: 'published', categoryIds: [cat.id], locationIds: [page.locations[0].id], variants: [variant] } }])
    for (const state of ['pending', 'ready']) await s.db.query("insert into admin_private.image_uploads(id,actor_id,product_id,mime,size_bytes,state) select $1,id,$2,'image/jpeg',100,$3 from admin_private.admin_users where role='owner'", [randomUUID(), saved.id, state])
    const snapshot = async () => (await s.db.query<{ value: unknown }>(`select jsonb_build_object(
      'owners',(select jsonb_agg(to_jsonb(x)) from admin_private.admin_users x),
      'sessions',(select jsonb_agg(to_jsonb(x)) from admin_private.admin_sessions x),
      'uploads',(select jsonb_agg(to_jsonb(x) order by id) from admin_private.image_uploads x),
      'products',(select jsonb_agg(to_jsonb(x)) from public.products x),
      'variants',(select jsonb_agg(to_jsonb(x)) from public.product_variants x)) value`)).rows[0].value
    const functions = async () => (await s.db.query(`select p.oid,n.nspname,p.proname,p.proacl::text,p.prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='admin_private' or n.nspname='public' and p.proname like 'teashop_%') and p.proname not in ('teashop_admin_catalog_read','teashop_admin_catalog_save') order by p.oid`)).rows
    const before = await snapshot(), funcs = await functions()
    await s.db.exec(await readFile(new URL('../supabase/migrations/20261030212348_admin_editor_drafts.sql', import.meta.url), 'utf8'))
    assert.equal(JSON.stringify(await snapshot()) === JSON.stringify(before), true)
    assert.equal(JSON.stringify(await functions()) === JSON.stringify(funcs), true)
    const edited = await s.rpc<ProductInput>('teashop_admin_catalog_save', [hash, 'products', { requestId: randomUUID(), entity: { ...saved, description: 'Обычное редактирование' } }])
    assert.equal(edited.status, 'published'); assert.equal(edited.variants[0].id, variant.id); assert.equal(edited.variants[0].priceMinor, 2345); assert.equal(edited.variants[0].available, true)
  } finally { await s.db.close() }
})

test('draft survives actual disk DB close/reopen, retaining unit, prices and availability', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'teashop-draft-reopen-')), hash = 'd'.repeat(64)
  const s = await adminDatabase({ media: true, dataDir: dir })
  let reopened: PGlite | undefined
  try {
    await s.rpc('teashop_admin_bootstrap_owner', [101, null]); await s.repository.telegram('101', 'disk-reopen', hash)
    const variants = [25,100].map((amount, i) => ({ id: randomUUID(), name: `${amount} г`, unit: 'g', amount, priceMinor: i ? 2450 : 850, available: Boolean(i), displayOrder: i }))
    const saved = await s.rpc<ProductInput>('teashop_admin_catalog_save', [hash, 'products', { requestId: randomUUID(), entity: { ...draft(), variants } }])
    await s.db.close(); reopened = new PGlite(dir)
    const page = (await reopened.query<{ value: CatalogPage }>('select public.teashop_admin_catalog_read($1,$2) value', [hash, { status: 'draft' }])).rows[0].value
    assert.equal(page.products[0].id, saved.id); assert.equal(page.products[0].description, 'Текст остаётся'); assert.equal(page.products[0].measurementUnit, 'g')
    assert.deepEqual(page.products[0].variants, variants)
    const published = (await reopened.query<{ value: CatalogPage }>('select public.teashop_admin_catalog_read($1,$2) value', [hash, { status: 'published' }])).rows[0].value
    assert.equal(published.products.length, 0)
    await assert.rejects(reopened.query('select public.teashop_admin_catalog_read($1,$2)', ['bad', {}]), /ADMIN_SESSION_REQUIRED/)
  } finally { if (reopened) await reopened.close(); else if (!s.db.closed) await s.db.close(); await rm(dir, { recursive: true, force: true }) }
})
