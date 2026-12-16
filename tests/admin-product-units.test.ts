import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { adminDatabase } from './fixtures/admin-database.ts'
import { selectMeasurementUnit, selectProductCategory } from '../src/app/admin-product-editor.ts'
import { productIssues } from '../src/app/admin-product-validation.ts'
import { variantsForSave } from '../src/app/admin-variant-editor.ts'
import { validateCommand, type ProductInput, type CatalogPage } from '../src/domain/admin-catalog.ts'
import { inspectCart, addToCart } from '../src/domain/cart.ts'
import type { Product } from '../src/domain/catalog.ts'
const draft = (): ProductInput => ({ id:randomUUID(),revision:0,name:'Тест',description:'Текст\nВторая строка',displayOrder:0,status:'draft',categoryIds:[],locationIds:[],variants:[],measurementUnit:'g',measurementUnitExplicit:false })
async function setup(throughVersion?:string) {
 const s=await adminDatabase({media:true,throughVersion}),hash='e'.repeat(64)
 await s.rpc('teashop_admin_bootstrap_owner',[101,null]);await s.repository.telegram('101','units-local',hash)
 const save=(kind:string,entity:unknown)=>s.rpc<ProductInput>('teashop_admin_catalog_save',[hash,kind,{requestId:randomUUID(),entity}])
 for(const key of ['puer','teaware'])await save('categories',{id:randomUUID(),revision:0,name:key,catalogKey:key,displayOrder:0,status:'published',categoryIds:[]})
 const read=()=>s.rpc<CatalogPage>('teashop_admin_catalog_read',[hash,{}]);return {...s,hash,save,read}
}
test('category selection retains even an untouched unit; explicit unit and variants always win',async()=>{
 const s=await setup();try{const page=await s.read(),tea=page.categories[0].id,ware=page.categories[1].id
 const cat=(key:string)=>page.categories.find(row=>row.catalogKey===key)!.id
 assert.equal(selectProductCategory(page,draft(),cat('teaware')).measurementUnit,'g')
 const explicit=selectMeasurementUnit(draft(),'g');assert.equal(explicit.measurementUnitExplicit,true)
 assert.equal(selectProductCategory(page,explicit,cat('teaware')).measurementUnit,'g')
 let p=selectMeasurementUnit(draft(),'pcs');p.variants[0].priceMinor=15500
 const same=selectMeasurementUnit(p,'pcs');assert.deepEqual(same.variants,p.variants)
 p=selectProductCategory(page,p,tea);p=selectProductCategory(page,p,ware);assert.equal(p.measurementUnit,'pcs');assert.equal(p.variants[0].priceMinor,15500)
 const reset=selectMeasurementUnit(p,'g');assert.deepEqual(reset.variants,[]);assert.equal(reset.description,p.description);assert.deepEqual(reset.categoryIds,p.categoryIds)
 }finally{await s.db.close()}
})
test('SQL6: tea pcs + teaware g save/read, source flag survives, storefront/cart contract carries units and price',async()=>{
 const s=await setup();try{let page=await s.read();assert.equal(page.productUnits?.version,1)
 for(const [key,unit]of [['puer','pcs'],['teaware','g']]as const){let p=selectMeasurementUnit(draft(),unit);p=selectProductCategory(page,p,page.categories.find(row=>row.catalogKey===key)!.id)
 if(unit==='g')p.variants=[{id:randomUUID(),name:'75 г',unit,amount:75,priceMinor:15500,available:true,displayOrder:0}];else p.variants[0].priceMinor=15500
 p=await s.save('products',{...p,status:'published'});page=await s.read();const reopened=page.products.find(row=>row.id===p.id)!
 assert.equal(reopened.measurementUnit,unit);assert.equal(reopened.measurementUnitExplicit,true);assert.equal(reopened.variants[0].priceMinor,15500)
 const view:Product={id:reopened.id,name:reopened.name,description:reopened.description,categoryIds:reopened.categoryIds,variants:reopened.variants,published:true};const cart=addToCart([], [view],{productId:p.id,variantId:p.variants[0].id,quantity:2})!;const inspection=inspectCart(cart,[view]);assert.equal(inspection.totalMinor,31000);assert.equal(inspection.lines[0].variant?.name,unit==='g'?'75 г':'1 шт.')
 }
 const implicit=await s.save('products',draft());assert.equal((await s.read()).products.find(row=>row.id===implicit.id)?.measurementUnitExplicit,false)
 }finally{await s.db.close()}
})
test('raw empty/zero/invalid/precision/duplicate weight is rejected before payload; corrections preserve price',()=>{
 const p=draft(),id=randomUUID();p.variants=[{id,name:'Своя фасовка',unit:'g',amount:Number.NaN,priceMinor:0,available:true,displayOrder:0}]
 for(const raw of ['', '0', '-1','abc','1.2345']){const issues=productIssues(p,{[id]:'155'},{[id]:raw},'draft');assert.ok(issues['weight-'+id]);assert.equal(issues.category,undefined);assert.throws(()=>variantsForSave(p.variants,{[id]:'155'}))}
 p.variants[0].amount=75;assert.deepEqual(productIssues(p,{[id]:'155'},{[id]:'75'},'draft'),{});assert.equal(variantsForSave(p.variants,{[id]:'155'})[0].priceMinor,15500)
 p.variants.push({...p.variants[0],id:randomUUID()});assert.match(productIssues(p,{[id]:'155'},{[id]:'75'},'draft')['weight-'+id],/уже есть/)
})
test('SQL6 and API reject invalid rows atomically, preserving links and owner gate',async()=>{
 const s=await setup();try{let p=selectProductCategory(await s.read(),draft(),(await s.read()).categories.find(row=>row.catalogKey==='puer')!.id);p={...p,variants:[{id:randomUUID(),name:'50 г',unit:'g',amount:50,priceMinor:15500,available:true,displayOrder:0}]};p=await s.save('products',p)
 const before=(await s.db.query('select * from public.products where id=$1',[p.id])).rows
 for(const amount of [null,0,-1,1.2345,'abc']){const entity={...p,description:'Не записать',variants:[{...p.variants[0],amount}]};assert.throws(()=>validateCommand('products',{requestId:randomUUID(),entity}));await assert.rejects(s.save('products',entity));assert.deepEqual((await s.db.query('select * from public.products where id=$1',[p.id])).rows,before)}
 await assert.rejects(s.save('products',{...p,variants:[p.variants[0],{...p.variants[0],id:randomUUID()}]}),/CATALOG_INVALID/)
 await assert.rejects(s.save('products',{...p,locationIds:[randomUUID()]}),/LOCATION_MISMATCH/)
 await assert.rejects(s.save('products',{...p,status:'published',variants:[]}),/PUBLISH_REQUIREMENTS/)
 await s.db.exec('update admin_private.admin_users set active=false');await assert.rejects(s.read(),/ADMIN_SESSION_REQUIRED/)
 }finally{await s.db.close()}
})
test('cloud-compatible SQL4 has no new capabilities; valid legacy save works, cross-unit/incomplete save fails',async()=>{
 const s=await setup('20261029225310');try{const page=await s.read();assert.equal(page.productUnits,undefined);assert.equal(page.drafts,undefined)
 let p=selectProductCategory(page,draft(),page.categories.find(row=>row.catalogKey==='puer')!.id);p.variants=[{id:randomUUID(),name:'25 г',unit:'g',amount:25,priceMinor:1000,available:true,displayOrder:0}];assert.equal((await s.save('products',p)).measurementUnit,'g')
 await assert.rejects(s.save('products',draft()),/CATEGORY_UNAVAILABLE/)
 p=selectProductCategory(page,selectMeasurementUnit(draft(),'pcs'),page.categories.find(row=>row.catalogKey==='puer')!.id);await assert.rejects(s.save('products',p),/UNIT_MISMATCH/)
 }finally{await s.db.close()}
})
test('SQL6 upgrade requires SQL5, preserves prior RPC identities and owner data; SQL5 remains separate',async()=>{
 const s=await setup('20261029225310');try{const migration=await readFile('supabase/migrations/20261031172601_product_measurement_units.sql','utf8');await assert.rejects(s.db.exec(migration),/DRAFT_MIGRATION_REQUIRED/);await s.db.exec('rollback')
 await s.db.exec(await readFile('supabase/migrations/20261030212348_admin_editor_drafts.sql','utf8'))
 const before=(await s.db.query('select * from admin_private.admin_users')).rows;const oid=(await s.db.query("select oid from pg_proc where proname='teashop_admin_catalog_save'")).rows
 await s.db.exec(migration);assert.deepEqual((await s.db.query('select * from admin_private.admin_users')).rows,before);assert.deepEqual((await s.db.query("select oid from pg_proc where proname='teashop_admin_catalog_save'")).rows,oid)
 const rights=(await s.db.query<{allowed:boolean}>("select has_function_privilege('anon','public.teashop_admin_catalog_save(text,text,jsonb)','execute') or has_function_privilege('authenticated','public.teashop_admin_catalog_save(text,text,jsonb)','execute') allowed")).rows[0].allowed;assert.equal(rights,false)
 }finally{await s.db.close()}
})
