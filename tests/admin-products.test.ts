import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { adminDatabase } from './fixtures/admin-database.ts'
import { parseByn, formatByn, validateCommand, type ProductInput, type TaxonomyInput } from '../src/domain/admin-catalog.ts'
import { createAdminHandler } from '../server/admin/handler.ts'
import { digest, sessionCookie } from '../server/admin/security.ts'
import { teaShopProjectRef, type AdminConfig } from '../server/admin/config.ts'

const token = 'a'.repeat(43), hash = 'b'.repeat(64)
function taxonomy(name = 'Категория'): TaxonomyInput { return { id:randomUUID(), name, revision:0, status:'published', displayOrder:0, categoryIds:[] } }
function product(category: string): ProductInput { return { ...taxonomy('Чай'), status:'draft', description:'Описание', categoryIds:[category], locationIds:[],
  variants:[{id:randomUUID(),name:'50 г',unit:'g',amount:50,priceMinor:1250,available:true,displayOrder:0}] } }
async function setup() {
  const state=await adminDatabase()
  await state.rpc('teashop_admin_bootstrap_owner',[101,null])
  await state.rpc('teashop_admin_telegram_login',[101,'local-only-replay',hash])
  const save=async <T extends ProductInput | TaxonomyInput>(kind:'products'|'categories'|'locations',entity:T,requestId=randomUUID()):Promise<T> => state.rpc('teashop_admin_catalog_save',[hash,kind,{requestId,entity}])
  return {...state,save}
}
test('BYN: точные копейки с запятой/точкой, безопасный предел и отказ округлять/парсить мусор',()=>{
  for(const [value,expected] of [['12,50',1250],['0.01',1],['0',0],['90071992547409.91',Number.MAX_SAFE_INTEGER]] as const){assert.equal(parseByn(value),expected);assert.equal(parseByn(formatByn(expected)),expected)}
  for(const value of ['-1','1.234','1e3','Infinity','','12 руб.','1,2.3','90071992547409.92'])assert.throws(()=>parseByn(value))
  const p=product(randomUUID());for(const value of [-1,0.1,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>validateCommand('products',{requestId:randomUUID(),entity:{...p,variants:[{...p.variants[0],priceMinor:value}]}}))
  assert.throws(()=>validateCommand('products',{requestId:randomUUID(),entity:{...p,variants:[{...p.variants[0],unit:'pcs',amount:1.5}]}}))
  assert.equal((validateCommand('products',{requestId:randomUUID(),entity:{...p,variants:[{...p.variants[0],amount:999999999.999}]}}).entity as ProductInput).variants[0].amount,999999999.999)
  assert.throws(()=>validateCommand('products',{requestId:randomUUID(),entity:{...p,variants:[{...p.variants[0],amount:1.0001}]}}))
})
test('RPC: черновик → редактирование → публикация → архив; связи, сортировка, аудит, поиск, повтор запроса и конфликт версий',async()=>{
  const {db,rpc,save}=await setup();try{
    await db.exec('set role service_role')
    const category=await save('categories',taxonomy()), category2=await save('categories',taxonomy('Другая'))
    const location=await save('locations',{...taxonomy('Долина'),categoryIds:[category.id]})
    const input={...product(category.id),categoryIds:[category.id,category2.id],locationIds:[location.id],displayOrder:2}
    const requestId=randomUUID(), first=await save('products',input,requestId)
    assert.equal(first.revision,1);assert.deepEqual(first.locationIds,[location.id]);assert.equal(first.variants[0].priceMinor,1250)
    assert.deepEqual(await save('products',input,requestId),first)
    await assert.rejects(save('products',{...input,name:'Другое'},requestId),/IDEMPOTENCY_CONFLICT/)
    const edited=await save('products',{...first,variants:[{...first.variants[0],priceMinor:1325}, {...first.variants[0],id:randomUUID(),name:'100 г',amount:100,displayOrder:1}]})
    assert.equal(edited.revision,2);assert.equal(edited.variants.length,2)
    await assert.rejects(save('products',{...first,name:'Потерянное обновление'}),/CATALOG_CONFLICT/)
    const published=await save('products',{...edited,status:'published'})
    await assert.rejects(save('categories',{...category,status:'archived'}),/ENTITY_IN_USE/)
    await assert.rejects(save('locations',{...location,status:'draft'}),/ENTITY_IN_USE/)
    const archived=await save('products',{...published,status:'archived'})
    const listing=await rpc<{products:ProductInput[];total:number}>('teashop_admin_catalog_read',[hash,{search:'чай',status:'archived'}])
    assert.equal(listing.total,1);assert.equal(listing.products[0].id,archived.id)
    assert.equal((await rpc<{total:number}>('teashop_admin_catalog_read',[hash,{search:'%'}])).total,0)
    assert.equal((await db.query<{n:number}>("select count(*)::int n from admin_private.audit_events where action='products.save'")).rows[0].n,4)
    const revisedLocation=await save('locations',{...location,status:'archived'})
    assert.equal(revisedLocation.revision,2)
    assert.equal((await db.query('select * from product_locations')).rows.length,1)
  }finally{await db.close()}
})
test('RPC: атомарный rollback фасовок/связей, публикация без доступных вариантов, чужие ID и сохранение ссылок заказов/фото',async()=>{
  const {db,save}=await setup();try{
    const c=await save('categories',taxonomy()), first=await save('products',product(c.id))
    const second=await save('products',product(c.id))
    const before=(await db.query('select * from product_variants where product_id=$1',[first.id])).rows
    await assert.rejects(save('products',{...first,name:'Не сохранится',categoryIds:[randomUUID()]}),/CATEGORY_UNAVAILABLE/)
    await assert.rejects(save('products',{...first,variants:[{...second.variants[0]}]}),/VARIANT_OWNERSHIP/)
    await assert.rejects(save('products',{...first,name:'Не сохранится',variants:[{...first.variants[0],priceMinor:-1}]}),/check constraint/)
    assert.deepEqual((await db.query('select * from product_variants where product_id=$1',[first.id])).rows,before)
    assert.equal((await db.query<{name:string}>('select name from products where id=$1',[first.id])).rows[0].name,first.name)
    await assert.rejects(save('products',{...first,status:'published',variants:[]}),/PUBLISH_REQUIREMENTS/)
    const order=(await db.query<{id:string}>("insert into orders(subtotal_minor,method,idempotency_key) values(1250,'pickup',gen_random_uuid()) returning id")).rows[0].id
    await db.query("insert into order_items(order_id,product_id,variant_id,product_name,variant_name,unit,amount,price_minor,quantity) values($1,$2,$3,'Снимок','50 г','g',50,1250,1)",[order,first.id,first.variants[0].id])
    await db.query('insert into product_images(product_id) values($1)',[first.id])
    const removed=await save('products',{...first,variants:[],status:'archived'})
    assert.equal(removed.variants.length,0)
    assert.equal((await db.query<{retired:boolean}>('select retired from product_variants where id=$1',[first.variants[0].id])).rows[0].retired,true)
    const snapshot=(await db.query<{variant_id:string;product_name:string}>('select variant_id,product_name from order_items')).rows[0]
    assert.equal(snapshot.variant_id,first.variants[0].id);assert.equal(snapshot.product_name,'Снимок')
    assert.equal((await db.query('select * from product_images')).rows.length,1)
    const restored=await save('products',{...removed,variants:[{...first.variants[0],id:randomUUID()}]})
    assert.equal(restored.variants.length,1)
    const pieces=await save('products',{...restored,variants:[{...restored.variants[0],name:'2 шт.',unit:'pcs',amount:2,priceMinor:0}]})
    assert.equal(pieces.variants[0].unit,'pcs');assert.equal(pieces.variants[0].amount,2);assert.equal(pieces.variants[0].priceMinor,0)
    const grams=await save('products',{...pieces,variants:[{...pieces.variants[0],name:'12,125 г',unit:'g',amount:12.125}]})
    assert.equal(grams.variants[0].amount,12.125)
    await assert.rejects(save('products',{...grams,variants:[grams.variants[0],{...grams.variants[0],id:randomUUID()}]}),/unique constraint/)
    assert.equal((await db.query<{currency:string}>('select currency from product_variants where id=$1',[grams.variants[0].id])).rows[0].currency,'BYN')
  }finally{await db.close()}
})
test('новые RPC и command log закрыты anon/authenticated; просроченная сессия/отозванный owner не пишут даже повтор команды',async()=>{
 const {db,rpc,save}=await setup();try{
  const c=taxonomy(),requestId=randomUUID();await save('categories',c,requestId)
  for(const role of ['anon','authenticated']){
    await db.exec(`set role ${role}`)
    await assert.rejects(rpc('teashop_admin_catalog_read',[hash,{}]),/permission denied/)
    await assert.rejects(rpc('teashop_admin_catalog_save',[hash,'categories',{requestId:randomUUID(),entity:taxonomy()}]),/permission denied/)
    await assert.rejects(db.query('select * from admin_private.catalog_commands'),/permission denied/)
    await db.exec('reset role')
  }
  await db.exec('update admin_private.admin_users set active=false')
  await assert.rejects(save('categories',c,requestId),/ADMIN_SESSION_REQUIRED/)
  await assert.rejects(rpc('teashop_admin_catalog_read',[hash,{}]),/ADMIN_SESSION_REQUIRED/)
  assert.equal((await db.query('select * from categories')).rows.length,1)
 }finally{await db.close()}
})
test('HTTP: owner/session/Origin/CSRF до CRUD, server validation и graceful DB ошибки не раскрывают SQL/ключи',async()=>{
 const {db,repository,save}=await setup();try{
  const config:AdminConfig={origin:'https://admin.example',supabaseUrl:`https://${teaShopProjectRef}.supabase.co`,secretKey:'test',publishableKey:null,botToken:null,emailOtpEnabled:false,sessionSecret:'c'.repeat(64),trustedVercelProxy:false}
  const sessionHash=digest(config.sessionSecret,'session',token)
  // Отдельная локальная HTTP-сессия через существующий login RPC.
  await repository.telegram('101','http-replay',sessionHash)
  const handler=createAdminHandler(config,repository,{sendOtp:async()=>{},verifyOtp:async()=>''})
  const headers={'Content-Type':'application/json',origin:config.origin,'X-Admin-Request':'1',cookie:`${sessionCookie}=${token}`,'X-CSRF-Token':digest(config.sessionSecret,'csrf',token)}
  const c=await save('categories',taxonomy())
  const command={requestId:randomUUID(),entity:product(c.id)}
  const send=(h:Record<string,string>,body:unknown=command)=>handler(new Request(config.origin+'/api/admin/products/save',{method:'POST',headers:h,body:JSON.stringify(body)}))
  assert.equal((await send({...headers,cookie:''})).status,401)
  assert.equal((await send({...headers,origin:'https://evil.example'})).status,403)
  assert.equal((await send({...headers,'X-CSRF-Token':'wrong'})).status,403)
  assert.equal((await send(headers,{...command,entity:{...command.entity,name:''}})).status,400)
  const response=await send(headers);assert.equal(response.status,200)
  const created=await response.json();assert.equal(created.revision,1)
  assert.equal((await send(headers)).status,200)
  assert.equal((await handler(new Request(config.origin+'/api/admin/catalog?status=bad',{headers}))).status,400)
  assert.equal((await handler(new Request(config.origin+'/api/admin/products/'+created.id,{headers}))).status,200)
  await db.exec('drop function public.teashop_admin_catalog_read(text,jsonb)')
  const missing=await handler(new Request(config.origin+'/api/admin/catalog',{headers}));assert.equal(missing.status,503);assert.deepEqual(await missing.json(),{error:{code:'CATALOG_MIGRATION_REQUIRED'}})
 }finally{await db.close()}
})

test('новая миграция поверх foundation/auth сохраняет существующего owner, сессию, товары и OID auth RPC',async()=>{
 const {readFile}=await import('node:fs/promises')
 const {db,rpc}=await adminDatabase({throughVersion:'20261027231944'})
 try{
  await rpc('teashop_admin_bootstrap_owner',[101,null]);await rpc('teashop_admin_telegram_login',[101,'upgrade-local',hash])
  const session=await rpc('teashop_admin_session_get',[hash])
  const oids=(await db.query("select oid,proname from pg_proc where proname like 'teashop_admin_%' order by oid")).rows
  const row=(await db.query<{id:string}>("insert into products(name) values('До миграции') returning id")).rows[0]
  await db.exec(await readFile(new URL('../supabase/migrations/20261028211249_admin_products.sql',import.meta.url),'utf8'))
  assert.deepEqual(await rpc('teashop_admin_session_get',[hash]),session)
  assert.deepEqual((await db.query("select oid,proname from pg_proc where proname like 'teashop_admin_%' and proname not like 'teashop_admin_catalog_%' order by oid")).rows,oids)
  assert.equal((await db.query<{revision:number}>('select revision from products where id=$1',[row.id])).rows[0].revision,1)
  const functions=await db.query<{prosecdef:boolean;proconfig:string[]}>('select prosecdef,proconfig from pg_proc where proname in (\'catalog_product\',\'teashop_admin_catalog_read\',\'teashop_admin_catalog_save\')')
  assert.equal(functions.rows.length,3);assert.ok(functions.rows.every(r=>!r.prosecdef&&r.proconfig.includes('search_path=""')))
 }finally{await db.close()}
})
