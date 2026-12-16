import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { adminDatabase } from './fixtures/admin-database.ts'
import { LocalMediaStore } from './fixtures/media-store.ts'
import { createAdminHandler } from '../server/admin/handler.ts'
import { digest, sessionCookie } from '../server/admin/security.ts'
import { mediaBuckets, sanitizeImage, type MediaAsset } from '../server/admin/media.ts'
import { catalogDatabaseError } from '../server/admin/catalog.ts'
import { teaShopProjectRef, type AdminConfig } from '../server/admin/config.ts'
import type { CatalogPage, ProductInput, TaxonomyInput } from '../src/domain/admin-catalog.ts'
import { backupStorage, verifyStorageBackup } from '../server/storage-backup.ts'
import { editorCategories } from '../src/config/product-editor.ts'
import { createClient } from '@supabase/supabase-js'
import { supabaseMediaStore } from '../server/admin/media-store.ts'
import { largePhotos } from './fixtures/large-photos.ts'

const token='a'.repeat(43),origin='https://teashop-products.example'
const config:AdminConfig={origin,supabaseUrl:`https://${teaShopProjectRef}.supabase.co`,secretKey:'LOCAL_ONLY',publishableKey:null,botToken:null,emailOtpEnabled:false,sessionSecret:'c'.repeat(64),trustedVercelProxy:false}
const hash=digest(config.sessionSecret,'session',token),csrf=digest(config.sessionSecret,'csrf',token)
const taxonomy=(name='Категория'):TaxonomyInput=>({id:randomUUID(),revision:0,name,status:'published',displayOrder:0,categoryIds:[]})
async function setup(){
 const state=await adminDatabase({media:true}),root=await mkdtemp(join(tmpdir(),'teashop-media-test-')),store=new LocalMediaStore(root)
 await state.rpc('teashop_admin_bootstrap_owner',[101,null]);await state.repository.telegram('101','media-local',hash)
 state.repository.media={store,async operation(h,op,payload){try{return await state.rpc<MediaAsset>('teashop_admin_media',[h,op,payload])}catch(error){catalogDatabaseError(error as Error)}}}
 const handler=createAdminHandler(config,state.repository,{sendOtp:async()=>{},verifyOtp:async()=>''})
 const req=(path:string,body?:unknown,headers:Record<string,string>={})=>new Request(`${origin}/api/admin/${path}`,{method:body===undefined?'GET':'POST',headers:{cookie:`${sessionCookie}=${token}`,...(body===undefined?{}:{origin,'content-type':'application/json','x-admin-request':'1','x-csrf-token':csrf}),...headers},body:body===undefined?undefined:JSON.stringify(body)})
 async function save<T extends TaxonomyInput|ProductInput>(kind:string,entity:T,requestId=randomUUID()):Promise<T>{if(kind!=='products')return state.rpc('teashop_admin_catalog_save',[hash,kind,{requestId,entity}]);const response=await handler(req(`${kind}/save`,{requestId,entity}));assert.equal(response.status,200,JSON.stringify(await response.clone().json()));return response.json()}
 const category=await save('categories',{...taxonomy('Имя не используется для привязки'),catalogKey:'oolong'})
 const page:CatalogPage=await(await handler(req('catalog'))).json(),location=page.editor!.categoryBindings.find(row=>row.categoryId===category.id)!.locationId
 const product:ProductInput={...taxonomy('Чай'),status:'draft',description:'',categoryIds:[category.id],locationIds:[location],variants:[{id:randomUUID(),name:'50 г',unit:'g',amount:50,priceMinor:1250,available:true,displayOrder:0}],imageIds:[],measurementUnit:'g'}
 const bytes=await sharp({create:{width:24,height:36,channels:3,background:'#38724c'}}).jpeg().withMetadata({orientation:6}).toBuffer()
 async function upload(p=product.id,source=bytes,mime='image/jpeg'){
   const id=randomUUID();const reserve=await handler(req('images/reserve',{id,productId:p,mime,size:source.length}));assert.equal(reserve.status,200)
   await store.put(mediaBuckets.quarantine,id,source)
   const response=await handler(req('images/finalize',{id,productId:p}));assert.equal(response.status,200,JSON.stringify(await response.clone().json()))
   return {id,...await response.json()}
 }
 return {...state,root,store,handler,req,save,product,category,bytes,upload,close:async()=>{await state.db.close();await rm(root,{recursive:true,force:true})}}
}

test('media: загрузка → private original + EXIF-free display → save/reopen/reorder/delete, ID и цены сохранены',async()=>{
 const s=await setup();try{
  const a=await s.upload(),b=await s.upload(),c=await s.upload()
  let product=await s.save('products',{...s.product,imageIds:[a.id,b.id,c.id]})
  assert.deepEqual(product.images?.map(row=>row.id),[a.id,b.id,c.id]);assert.equal(product.variants[0].id,s.product.variants[0].id)
  const originals=await s.store.get(mediaBuckets.permanent,`${a.id}/original`);assert.deepEqual(originals,new Uint8Array(s.bytes))
  const display=await s.handler(s.req(`images/${a.id}/display`));assert.equal(display.status,200);assert.match(display.headers.get('cache-control')! ,/no-store/)
  const decoded=await sharp(Buffer.from(await display.arrayBuffer())).metadata();assert.equal(decoded.format,'webp');assert.equal(decoded.exif,undefined);assert.equal(decoded.orientation,undefined);assert.equal(decoded.width,36);assert.equal(decoded.height,24)
  product=await s.save('products',{...product,imageIds:[c.id,b.id,a.id],status:'published'})
  assert.equal(product.status,'published');assert.deepEqual(product.images?.map(row=>row.id),[c.id,b.id,a.id])
  product=await s.save('products',{...product,imageIds:[b.id,a.id]})
  const rows=await s.db.query<{id:string;is_primary:boolean}>('select id,is_primary from product_images where deleted_at is null order by display_order')
  assert.deepEqual(rows.rows,[{id:b.id,is_primary:true},{id:a.id,is_primary:false}]);assert.equal((await s.handler(s.req(`images/${c.id}/display`))).status,404)
  assert.ok((await s.store.get(mediaBuckets.permanent,`${c.id}/original`)).length>0)
  const page:CatalogPage=await(await s.handler(s.req('catalog'))).json();assert.deepEqual(page.products[0].images?.map(row=>row.id),[b.id,a.id]);assert.equal(page.products[0].status,'published')
  const freshStore=new LocalMediaStore(s.root);assert.deepEqual(await freshStore.get(mediaBuckets.permanent,`${a.id}/original`),originals)
  const key=randomBytes(32),objects=[a,b,c].flatMap(asset=>[{bucket:mediaBuckets.permanent,key:`${asset.id}/original`},{bucket:mediaBuckets.permanent,key:`${asset.id}/display`}])
  await backupStorage(s.store,objects,key,join(s.root,'backup'));const receipt=await verifyStorageBackup(join(s.root,'backup'),key,join(s.root,'restore'));assert.equal(receipt.count,6);key.fill(0)
  assert.deepEqual(await new LocalMediaStore(join(s.root,'restore')).get(mediaBuckets.permanent,`${a.id}/original`),originals)
 }finally{await s.close()}
})

test('media: rollback, conflict и повтор полной команды не создают дублей и не меняют историю',async()=>{
 const s=await setup();try{
  const a=await s.upload(),requestId=randomUUID(),entity={...s.product,imageIds:[a.id]}
  const first=await s.save('products',entity,requestId),again=await s.save('products',entity,requestId);assert.deepEqual(again,first)
  assert.equal((await s.db.query('select * from image_versions')).rows.length,2)
  assert.equal((await s.handler(s.req('products/save',{requestId,entity:{...entity,imageIds:[]}}))).status,409)
  assert.equal((await s.handler(s.req('products/save',{requestId:randomUUID(),entity:{...entity,name:'Устаревшее'}}))).status,409)
  assert.equal((await s.handler(s.req('products/save',{requestId:randomUUID(),entity:{...first,imageIds:[randomUUID()]}}))).status,404)
  assert.equal((await s.db.query<{revision:number}>('select revision from products')).rows[0].revision,first.revision)
  await assert.rejects(s.db.exec('delete from image_versions'),/IMAGE_HISTORY_IMMUTABLE/)
 }finally{await s.close()}
})

test('media: чужой product/id, отсутствие cookie, Origin/CSRF и отзыв owner закрыты без раскрытия объектов',async()=>{
 const s=await setup();try{
  const a=await s.upload(),other={...s.product,id:randomUUID(),imageIds:[a.id]}
  assert.equal((await s.handler(s.req('products/save',{requestId:randomUUID(),entity:other}))).status,404)
  for(const headers of [{cookie:''},{origin:'https://evil.example'},{'x-csrf-token':'bad'}] as Record<string,string>[]){
   const r=await s.handler(s.req('images/reserve',{id:randomUUID(),productId:s.product.id,mime:'image/jpeg',size:s.bytes.length},headers));assert.ok([401,403].includes(r.status));assert.doesNotMatch(await r.text(),/supabase|object_key|actor_id|LOCAL_ONLY/)
  }
  await s.db.exec('update admin_private.admin_users set active=false')
  assert.equal((await s.handler(s.req(`images/${a.id}/display`))).status,401)
  assert.equal((await s.handler(s.req('images/finalize',{id:a.id,productId:s.product.id}))).status,401)
 }finally{await s.close()}
})

test('media: повреждение/подмена MIME, анимация, размеры и отсутствующий Storage не дают ready/success',async()=>{
 const s=await setup();try{
  for(const [bytes,mime] of [[Buffer.from('<svg/>'),'image/jpeg'],[s.bytes,'image/png']] as const){
   const id=randomUUID();assert.equal((await s.handler(s.req('images/reserve',{id,productId:s.product.id,mime,size:bytes.length}))).status,200)
   await s.store.put(mediaBuckets.quarantine,id,bytes)
   assert.equal((await s.handler(s.req('images/finalize',{id,productId:s.product.id}))).status,400)
   assert.equal((await s.db.query<{state:string}>('select state from admin_private.image_uploads where id=$1',[id])).rows[0].state,'pending')
  }
  for(const bad of [{mime:'image/svg+xml',size:1},{mime:'image/jpeg',size:10485761}])assert.equal((await s.handler(s.req('images/reserve',{id:randomUUID(),productId:s.product.id,...bad}))).status,400)
  await assert.rejects(sanitizeImage(new Uint8Array(), 'image/jpeg'))
  s.store.available=false;assert.equal((await s.handler(s.req('images/reserve',{id:randomUUID(),productId:s.product.id,mime:'image/jpeg',size:1}))).status,503)
 }finally{await s.close()}
})

test('серверные категории: имена не участвуют; red/black вместе, Другое и пустой pcs черновик сохраняются',async()=>{
 const s=await setup();try{
  for(const category of editorCategories){const mapping=await s.db.query('select * from admin_private.category_map($1)',[category.key]);assert.deepEqual(mapping.rows,[{map_key:category.mapKey,label:category.location,unit:category.unit}])}
  const red=await s.save('categories',{...taxonomy('A'),catalogKey:'red'}),black=await s.save('categories',{...taxonomy('B'),catalogKey:'black'}),other=await s.save('categories',{...taxonomy('C'),catalogKey:'other'})
  const page:CatalogPage=await(await s.handler(s.req('catalog'))).json(),binding=(id:string)=>page.editor!.categoryBindings.find(row=>row.categoryId===id)!
  assert.equal(binding(red.id).locationId,binding(black.id).locationId)
  assert.equal(page.locations.find(row=>row.id===binding(other.id).locationId)?.name,'Чайная сокровищница')
  const canonical=page.locations.find(row=>row.id===binding(other.id).locationId)!
  assert.equal((await s.handler(s.req('locations/save',{requestId:randomUUID(),entity:{...canonical,categoryIds:[]}}))).status,403)
  assert.equal((await s.handler(s.req('products/save',{requestId:randomUUID(),entity:{...s.product,locationIds:[randomUUID()]}}))).status,400)
  const saved=await s.save('products',{...s.product,categoryIds:[other.id],locationIds:[binding(other.id).locationId],variants:[],measurementUnit:'pcs'})
  assert.equal(saved.measurementUnit,'pcs')
  assert.equal((await s.handler(s.req('products/save',{requestId:randomUUID(),entity:{...s.product,variants:[{...s.product.variants[0],unit:'pcs'}]}}))).status,400)
 }finally{await s.close()}
})

test('upgrade сохраняет старые категории/фасовки/owner/session и OID функций Auth; новые права закрыты',async()=>{
 const s=await adminDatabase();try{
  await s.rpc('teashop_admin_bootstrap_owner',[101,null]);await s.repository.telegram('101','upgrade-local',hash)
  const before=await s.db.query("select oid from pg_proc where proname='teashop_admin_session_get'")
  const c1=taxonomy('Legacy A'),c2=taxonomy('Legacy B'),loc=taxonomy('Legacy location')
  for(const entity of [c1,c2])await s.rpc('teashop_admin_catalog_save',[hash,'categories',{requestId:randomUUID(),entity}])
  await s.rpc('teashop_admin_catalog_save',[hash,'locations',{requestId:randomUUID(),entity:{...loc,categoryIds:[c1.id,c2.id]}}])
  const old=await s.rpc<ProductInput>('teashop_admin_catalog_save',[hash,'products',{requestId:randomUUID(),entity:{...taxonomy('Legacy product'),description:'Original',displayOrder:42,categoryIds:[c1.id,c2.id],locationIds:[loc.id],variants:[{id:randomUUID(),name:'Старая упаковка',unit:'g',amount:75,priceMinor:1234,available:false,displayOrder:3},{id:randomUUID(),name:'Старый набор',unit:'pcs',amount:1,priceMinor:700,available:true,displayOrder:8}]}}])
  await s.db.exec(await readFile(new URL('../supabase/migrations/20261029225310_admin_media_storage.sql',import.meta.url),'utf8'))
  assert.deepEqual((await s.db.query("select oid from pg_proc where proname='teashop_admin_session_get'")).rows,before.rows)
  assert.ok(await s.repository.session(hash))
  const updated=await s.rpc<ProductInput>('teashop_admin_catalog_save',[hash,'products',{requestId:randomUUID(),entity:{...old,name:'Edited legacy'}}])
  assert.deepEqual(updated.variants,old.variants);assert.deepEqual(updated.categoryIds,old.categoryIds);assert.deepEqual(updated.locationIds,old.locationIds);assert.equal(updated.displayOrder,42);assert.equal(updated.status,'published')
  const rights=await s.db.query<{ok:boolean}>("select bool_and(not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE') and has_function_privilege('service_role',p.oid,'EXECUTE') and not p.prosecdef) ok from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='admin_private' and p.proname like 'catalog_%') or p.proname='teashop_admin_media'")
  assert.equal(rights.rows[0].ok,true)
  for(const role of ['anon','authenticated'])await assert.rejects(s.db.exec(`set role ${role};select * from admin_private.image_uploads`),/permission denied/).finally(()=>s.db.exec('reset role'))
 }finally{await s.db.close()}
})

test('Storage restrictive policy изолирует только TeaShop; broad permissive policy не открывает наши buckets',async()=>{
 const s=await adminDatabase();try{
  await s.db.exec("create schema storage;create table storage.objects(id uuid default gen_random_uuid(),bucket_id text);alter table storage.objects enable row level security;alter table storage.objects force row level security;grant usage on schema storage to anon,authenticated;grant all on storage.objects to anon,authenticated;create policy legacy_allow on storage.objects for all to anon,authenticated using(true) with check(true);insert into storage.objects(bucket_id) values('other-bucket'),('teashop-media'),('teashop-quarantine')")
  await s.db.exec(await readFile(new URL('../supabase/migrations/20261029225310_admin_media_storage.sql',import.meta.url),'utf8'))
  for(const role of ['anon','authenticated']){
   await s.db.exec(`set role ${role}`);assert.deepEqual((await s.db.query('select bucket_id from storage.objects')).rows,[{bucket_id:'other-bucket'}])
   await assert.rejects(s.db.exec("insert into storage.objects(bucket_id) values('teashop-media')"),/row-level security/)
   await assert.rejects(s.db.exec("select public.teashop_storage_purge('plan')"),/permission denied/);await s.db.exec('reset role')
  }
 }finally{await s.db.close()}
})

test('purge: только после retention+backup, claim блокирует повторное прикрепление, immutable history остаётся',async()=>{
 const s=await setup();try{
  const a=await s.upload();let p=await s.save('products',{...s.product,imageIds:[a.id]})
  await assert.rejects(s.rpc('teashop_storage_purge',['claim',[a.id],randomUUID()]),/MEDIA_NOT_FOUND/)
  p=await s.save('products',{...p,imageIds:[]});assert.deepEqual(await s.rpc('teashop_storage_purge',['plan']),[])
  await s.db.exec("update admin_private.image_uploads set deleted_at=now()-interval '8 days',created_at=now()-interval '8 days'")
  assert.deepEqual(await s.rpc('teashop_storage_purge',['plan']),[a.id]);await assert.rejects(s.rpc('teashop_storage_purge',['claim',[a.id],null]),/BACKUP_REQUIRED/)
  const backup=randomUUID();await s.rpc('teashop_storage_purge',['claim',[a.id],backup])
  assert.equal((await s.handler(s.req('products/save',{requestId:randomUUID(),entity:{...p,imageIds:[a.id]}}))).status,404)
  await s.rpc('teashop_storage_purge',['done',[a.id],backup]);assert.equal((await s.db.query('select * from image_versions')).rows.length,2);assert.deepEqual(await s.rpc('teashop_storage_purge',['plan']),[])
 }finally{await s.close()}
})

test('Supabase SDK adapter: private bucket gate, signed quarantine-only URL, immutable writes и binary reads',async()=>{
 let isPublic=true;const writes:RequestInit[]=[]
 const client=createClient(`https://${teaShopProjectRef}.supabase.co`,'LOCAL_ONLY',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(input,init)=>{
  const path=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url).pathname
  if(path.includes('/bucket/'))return Response.json({id:path.split('/').at(-1),name:'local',public:isPublic,file_size_limit:10485760,allowed_mime_types:['image/jpeg','image/png','image/webp']})
  if(path.includes('/object/upload/sign/'))return Response.json({url:`/object/upload/sign/teashop-quarantine/${path.split('/').at(-1)}?token=LOCAL_ONLY`})
  if(init?.method==='POST'){writes.push(init);return Response.json({Key:'teashop-media/local/original'})}
  return new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/jpeg'}})
 }}})
 const store=supabaseMediaStore(client);await assert.rejects(store.assertConfiguration());isPublic=false;await store.assertConfiguration()
 const id=randomUUID(),url=new URL(await store.signedUpload(id));assert.equal(url.hostname,`${teaShopProjectRef}.supabase.co`);assert.ok(url.pathname.endsWith(`teashop-quarantine/${id}`))
 await store.put(mediaBuckets.permanent,`${id}/original`,new Uint8Array([1,2,3]),'image/jpeg');assert.equal(new Headers(writes[0].headers).get('x-upsert'),'false')
 assert.deepEqual(await store.get(mediaBuckets.permanent,`${id}/original`),new Uint8Array([1,2,3]))
})

test('large photos: valid JPEG/PNG/WebP at 95–100% of 10 MiB finalize, decode and reopen',async()=>{
 const s=await setup();try{
  const ids:string[]=[]
  for(const photo of await largePhotos()){
   const asset=await s.upload(s.product.id,photo.bytes,photo.mime);ids.push(asset.id)
   const original=await s.store.get(mediaBuckets.permanent,`${asset.id}/original`);assert.equal(original.length,photo.bytes.length)
   const response=await s.handler(s.req(`images/${asset.id}/display`));assert.equal(response.status,200)
   const metadata=await sharp(Buffer.from(await response.arrayBuffer())).metadata();assert.equal(metadata.format,'webp');assert.equal(metadata.exif,undefined)
  }
  await s.save('products',{...s.product,imageIds:ids})
  const page:CatalogPage=await(await s.handler(s.req('catalog'))).json();assert.deepEqual(page.products[0].images?.map(row=>row.id),ids)
 }finally{await s.close()}
})

test('media recovery contract: same reservation, metadata conflict, busy lease, expiry and ready retry',async()=>{
 const s=await setup();try{
  const id=randomUUID(),body={id,productId:s.product.id,mime:'image/jpeg',size:s.bytes.length}
  for(let i=0;i<2;i++)assert.equal((await s.handler(s.req('images/reserve',body))).status,200)
  assert.equal((await s.db.query('select id from admin_private.image_uploads where id=$1',[id])).rows.length,1)
  assert.equal((await s.db.query("select id from admin_private.audit_events where entity_id=$1 and action='images.reserve'",[id])).rows.length,1)
  assert.equal((await s.handler(s.req('images/reserve',{...body,size:body.size+1}))).status,409)
  await s.store.put(mediaBuckets.quarantine,id,s.bytes)
  await s.rpc('teashop_admin_media',[hash,'claim',{id,productId:s.product.id,leaseId:randomUUID()}])
  let response=await s.handler(s.req('images/finalize',{id,productId:s.product.id}));assert.equal(response.status,409);assert.equal((await response.json()).error.code,'MEDIA_BUSY')
  await s.db.query("update admin_private.image_uploads set lease_until=now()-interval '1 second' where id=$1",[id])
  assert.equal((await s.handler(s.req('images/finalize',{id,productId:s.product.id}))).status,200)
  await s.db.query("update admin_private.image_uploads set created_at=now()-interval '3 hours' where id=$1",[id])
  assert.equal((await s.handler(s.req('images/finalize',{id,productId:s.product.id}))).status,200)
  assert.equal((await s.db.query("select id from admin_private.audit_events where entity_id=$1 and action='images.complete'",[id])).rows.length,1)
  const expired=randomUUID();assert.equal((await s.handler(s.req('images/reserve',{...body,id:expired}))).status,200)
  await s.db.query("update admin_private.image_uploads set created_at=now()-interval '16 minutes' where id=$1",[expired])
  for(const path of ['images/reserve','images/finalize']){
   response=await s.handler(s.req(path,{...body,id:expired}));assert.equal(response.status,409);assert.equal((await response.json()).error.code,'MEDIA_EXPIRED')
  }
  assert.equal((await s.db.query<{state:string}>('select state from admin_private.image_uploads where id=$1',[expired])).rows[0].state,'pending')
 }finally{await s.close()}
})

test('неизвестная прежняя история изображений останавливает upgrade без изменения данных',async()=>{
 const s=await adminDatabase();try{
  await s.db.exec("insert into products(id,name) values('00000000-0000-4000-8000-000000000001','Legacy photo product');insert into product_images(product_id) values('00000000-0000-4000-8000-000000000001')")
  await assert.rejects(s.db.exec(await readFile(new URL('../supabase/migrations/20261029225310_admin_media_storage.sql',import.meta.url),'utf8')),/LEGACY_IMAGE_IMPORT_REQUIRED/)
  await s.db.exec('rollback') // Isolated local transactional test only; never a cloud rollback.
  assert.equal((await s.db.query('select * from product_images')).rows.length,1)
  assert.equal((await s.db.query("select * from information_schema.columns where table_schema='public' and table_name='products' and column_name='measurement_unit'")).rows.length,0)
 }finally{await s.db.close()}
})

test('thumbnail cache only after fresh owner/config checks; original display and source bytes are unchanged',async()=>{
 const s=await setup();try{
  const uploaded=await s.upload(),path=`images/${uploaded.id}/display`,get=s.store.get.bind(s.store);let downloads=0
  s.store.get=async(...args)=>{downloads++;return get(...args)}
  const first=await s.handler(s.req(path+'?size=thumb'));assert.equal(first.status,200);assert.equal(first.headers.get('cache-control'),'private, no-store');assert.equal(first.headers.get('vercel-cdn-cache-control'),'no-store')
  const thumb=Buffer.from(await first.arrayBuffer()),size=await sharp(thumb).metadata();assert.ok(size.width!<=240&&size.height!<=240);assert.equal(downloads,1)
  const warm=await s.handler(s.req(path+'?size=thumb'));assert.deepEqual(Buffer.from(await warm.arrayBuffer()),thumb);assert.equal(downloads,1)
  const display=await s.handler(s.req(path));assert.equal(display.status,200);assert.deepEqual(new Uint8Array(await display.arrayBuffer()),await get(mediaBuckets.permanent,`${uploaded.id}/display`));assert.equal(downloads,2)
  s.store.available=false;assert.equal((await s.handler(s.req(path+'?size=thumb'))).status,503);s.store.available=true
  await s.db.exec('update admin_private.admin_users set active=false');assert.equal((await s.handler(s.req(path+'?size=thumb'))).status,401);assert.equal(downloads,2)
 }finally{await s.close()}
})
