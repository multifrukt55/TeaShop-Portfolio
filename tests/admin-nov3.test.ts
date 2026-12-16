import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { adminDatabase } from './fixtures/admin-database.ts'
import { fixedTaxonomy } from '../src/config/fixed-taxonomy.ts'
import { createAdminHandler } from '../server/admin/handler.ts'
import { teaShopProjectRef, type AdminConfig } from '../server/admin/config.ts'
import { digest, sessionCookie } from '../server/admin/security.ts'
import type { CatalogPage, ProductInput } from '../src/domain/admin-catalog.ts'
import { publicationLabels } from '../src/domain/admin-catalog.ts'
import { productGroups, productPrices, missingProductData } from '../src/app/admin-product-list.ts'
import { productIssues } from '../src/app/admin-product-validation.ts'
import { preloadProfileAccess, takeProfileAccess } from '../src/app/admin-profile-access.ts'
const token='a'.repeat(43), origin='https://nov3.example'
const config:AdminConfig={origin,supabaseUrl:`https://${teaShopProjectRef}.supabase.co`,secretKey:'LOCAL_ONLY',publishableKey:null,botToken:'LOCAL_BOT_TOKEN',emailOtpEnabled:false,sessionSecret:'c'.repeat(64),trustedVercelProxy:false}
const hash=digest(config.sessionSecret,'session',token),csrf=digest(config.sessionSecret,'csrf',token)
function signed(id=101){const data=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,is_bot:false,first_name:'Synthetic'}),query_id:randomUUID()});const check=[...data].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');data.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(config.botToken!).digest()).update(check).digest('hex'));return data.toString()}
function req(path:string,body?:unknown,cookie=true){return new Request(origin+'/api/admin/'+path,{method:body===undefined?'GET':'POST',headers:{...(cookie?{cookie:`${sessionCookie}=${token}`} : {}),...(body===undefined?{}:{origin,'content-type':'application/json','x-admin-request':'1','x-csrf-token':csrf})},body:body===undefined?undefined:JSON.stringify(body)})}
async function setup(){const s=await adminDatabase({media:true});await s.rpc('teashop_admin_bootstrap_owner',[101,null]);await s.repository.telegram('101','nov3',hash);const handler=createAdminHandler(config,s.repository,{sendOtp:async()=>{},verifyOtp:async()=>''});const read=(query:Record<string,unknown>={})=>s.rpc<CatalogPage>('teashop_admin_catalog_read',[hash,query]);return {...s,handler,read}}
const blank=():ProductInput=>({id:randomUUID(),revision:0,name:'Архив без цены',description:'Текст\nСтрока',status:'draft',displayOrder:0,categoryIds:[],locationIds:[],variants:[],measurementUnit:'pcs',measurementUnitExplicit:true,imageIds:[]})

test('v1 taxonomy: exactly agreed ten; seed is idempotent, preserves manual category and existing map identity',async()=>{
 const s=await setup();try{
  const manual=await s.rpc<{id:string}>('teashop_admin_catalog_save',[hash,'categories',{requestId:randomUUID(),entity:{id:randomUUID(),revision:0,name:'Ручная категория',status:'draft',displayOrder:81,categoryIds:[],catalogKey:'puer'}}]);
  const before=(await s.db.query('select * from categories where id=$1',[manual.id])).rows;const location=(await s.read()).locations[0];const links=(await s.db.query('select * from location_categories where category_id=$1',[manual.id])).rows
  const sql=await readFile('tests/fixtures/admin-v1-taxonomy.sql','utf8');await s.db.exec(sql);const page=await s.read();assert.equal(page.categories.length,11);assert.equal(page.locations.length,10);assert.equal(fixedTaxonomy.length,10);assert.equal(fixedTaxonomy.find(v=>v.catalogKey==='red')?.name,'Красный и чёрный чай');assert.ok(!fixedTaxonomy.some(v=>String(v.catalogKey)==='black'))
  assert.deepEqual((await s.db.query('select * from categories where id=$1',[manual.id])).rows,before);assert.deepEqual((await s.db.query('select * from location_categories where category_id=$1',[manual.id])).rows,links);assert.equal(page.locations.find(v=>v.mapKey==='puer-island')?.id,location.id);assert.equal(page.locations.find(v=>v.id===location.id)?.name,location.name);assert.equal(page.locations.find(v=>v.id===location.id)?.status,'published')
  const snapshot=await s.read();await s.db.exec(sql);assert.deepEqual(await s.read(),snapshot)
  for(const row of fixedTaxonomy){const cat=page.categories.find(v=>v.id===row.id)!;assert.equal(cat.status,'published');const binding=page.editor!.categoryBindings.find(v=>v.categoryId===cat.id)!;assert.equal(page.locations.find(v=>v.id===binding.locationId)?.status,'published')}
 }finally{await s.db.close()}
})
test('SQL7: combined filters and counts cover later pages; grouping uses actual links and missing location survives',async()=>{
 const s=await setup();try{
  await s.db.exec(await readFile('tests/fixtures/admin-v1-taxonomy.sql','utf8'));const puer=fixedTaxonomy[0],oolong=fixedTaxonomy[1]
  for(let i=0;i<67;i++){const def=i<36?puer:oolong;const id=randomUUID();await s.db.query('insert into products(id,name,description,status) values($1,$2,$3,$4)',[id,`Найти ${i}`,`Полный текст ${i}`,i%3===0?'published':i%3===1?'draft':'archived']);await s.db.query('insert into product_categories(product_id,category_id) values($1,$2)',[id,def.id]);await s.db.query('insert into product_locations(product_id,location_id) values($1,$2)',[id,def.locationId])}
  const orphan=await s.rpc<ProductInput>('teashop_admin_catalog_save',[hash,'products',{requestId:randomUUID(),entity:blank()}]);
  const first=await s.read({view:'locations'});assert.equal(first.total,68);assert.equal(first.products.length,30);assert.equal(first.list?.groups.reduce((n,v)=>n+v.total,0),68)
  const filtered=await s.read({view:'locations',search:'Найти',status:'unpublished',categoryId:oolong.id,locationId:oolong.locationId});assert.equal(filtered.total,20);assert.ok(filtered.products.every(p=>p.status!=='published'&&p.categoryIds.includes(oolong.id)&&p.locationIds.includes(oolong.locationId)));assert.equal(productGroups(filtered)[0].name,'Долина улунов')
  const second=await s.read({view:'locations',offset:60});assert.equal(second.products.length,8);assert.ok(second.products.some(p=>p.id===orphan.id));assert.equal(productGroups(second).at(-1)?.name,'Без категории или локации')
  const full=await s.read({search:'Найти 42'});assert.equal(full.products[0].description,'Полный текст 42');const summary=await s.read({view:'locations',search:'Найти 42'});assert.equal(summary.products[0].description,'Полный текст 42');assert.equal((await s.read({id:summary.products[0].id})).products[0].description,'Полный текст 42')
  const previousOrder=(await s.db.query<{id:string}>('select id from products order by display_order,id limit 30')).rows.map(p=>p.id)
  assert.deepEqual((await s.read()).products.map(p=>p.id),previousOrder)
  await s.db.query('insert into product_locations(product_id,location_id) values($1,$2)',[summary.products[0].id,puer.locationId])
  const scoped=await s.read({view:'locations',search:'Найти 42',locationId:oolong.locationId})
  assert.deepEqual(scoped.list?.groups,[{locationId:oolong.locationId,total:1}])
  assert.equal(productGroups(scoped,oolong.locationId)[0].name,'Долина улунов')
  const bad=await s.handler(req('catalog?category=not-a-uuid'));assert.equal(bad.status,400)
  await s.db.exec('update admin_private.admin_users set active=false');await assert.rejects(s.read({view:'locations'}),/ADMIN_SESSION_REQUIRED/)
 }finally{await s.db.close()}
})
test('two UI statuses preserve existing archive/draft; name-only archive and publish/archive/reopen keep fields',async()=>{
 const s=await setup();try{
  assert.equal(publicationLabels.draft,'Архив');assert.equal(publicationLabels.archived,'Архив');assert.equal(publicationLabels.published,'Опубликовано');const p=blank();assert.deepEqual(productIssues(p,{}, {},'draft'),{})
  const saved=await s.rpc<ProductInput>('teashop_admin_catalog_save',[hash,'products',{requestId:randomUUID(),entity:p}]);assert.deepEqual((await s.read({id:saved.id})).products[0],saved);assert.equal(missingProductData(saved),'Нет фото и цены');await assert.rejects(s.rpc('teashop_admin_catalog_save',[hash,'products',{requestId:randomUUID(),entity:{...saved,status:'published'}}]),/CATEGORY_UNAVAILABLE|PUBLISH_REQUIREMENTS/)
  await s.db.exec(await readFile('tests/fixtures/admin-v1-taxonomy.sql','utf8'));const c=fixedTaxonomy[0];const row={id:randomUUID(),name:'1 шт.',amount:1,unit:'pcs',priceMinor:15500,available:true,displayOrder:0};const pub=await s.rpc<ProductInput>('teashop_admin_catalog_save',[hash,'products',{requestId:randomUUID(),entity:{...saved,categoryIds:[c.id],locationIds:[c.locationId],status:'published',variants:[row]}}]);assert.match(productPrices(pub),/1 шт. — 155,00 BYN/)
  const archive=await s.rpc<ProductInput>('teashop_admin_catalog_save',[hash,'products',{requestId:randomUUID(),entity:{...pub,status:'draft'}}]);assert.equal(archive.description,p.description);assert.deepEqual(archive.variants,pub.variants);assert.equal((await s.read({status:'unpublished'})).total,1)
  for(const kind of ['categories','locations']){const response=await s.handler(req(kind+'/save',{requestId:randomUUID(),entity:{id:randomUUID()}}));assert.equal(response.status,403);assert.equal((await response.json()).error.code,'TAXONOMY_READ_ONLY')}
 }finally{await s.db.close()}
})
test('combined access endpoint: verified cookie or signed active owner only; bad signature/buyer/revocation/Origin cannot expose owner',async()=>{
 const s=await setup();try{
  const existing=await s.handler(req('auth/access',{initData:'invalid'}));assert.equal(existing.status,200);assert.equal((await existing.json()).state,'authorized')
  const eligible=await s.handler(req('auth/access',{initData:signed()},false));assert.deepEqual(await eligible.json(),{state:'eligible'})
  const buyer=await s.handler(req('auth/access',{initData:signed(102)},false));assert.deepEqual(await buyer.json(),{state:'login'})
  assert.equal((await s.handler(req('auth/access',{initData:'invalid'},false))).status,401)
  const foreign=new Request(origin+'/api/admin/auth/access',{method:'POST',headers:{origin:'https://other.example','content-type':'application/json','x-admin-request':'1'},body:JSON.stringify({initData:signed()})});assert.equal((await s.handler(foreign)).status,403)
  await s.db.exec('update admin_private.admin_users set active=false');const revoked=await s.handler(req('auth/access',{initData:signed()}));assert.deepEqual(await revoked.json(),{state:'login'})
 }finally{await s.db.close()}
})
test('profile coalesces simultaneous checks but never caches completed permission results',async()=>{
 const previous=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;await new Promise(r=>setTimeout(r,5));return Response.json({admin:{role:'owner',id:'synthetic'}})}
 try{const a=preloadProfileAccess(),b=takeProfileAccess(),c=takeProfileAccess();await Promise.all([a,b,c]);assert.equal(calls,1);globalThis.fetch=async()=>{calls++;return Response.json({error:{code:'ADMIN_SESSION_REQUIRED'}},{status:401})};assert.equal((await takeProfileAccess()).state,'login');assert.equal(calls,2)}finally{globalThis.fetch=previous}
})
