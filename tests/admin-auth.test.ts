import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { verifyTelegramInitData } from '../server/admin/telegram.ts'
import { readAdminConfig, teaShopProjectRef, type AdminConfig } from '../server/admin/config.ts'
import { createAdminHandler } from '../server/admin/handler.ts'
import { digest, sessionCookie, challengeCookie, otpClientAddress, type AdminError } from '../server/admin/security.ts'
import type { BrowserAuth } from '../server/admin/repository.ts'
import { serverClients } from '../server/admin/repository.ts'
import { adminDatabase } from './fixtures/admin-database.ts'

const bot = '123456:TEST_ONLY'
function signed(user: unknown = { id: 101 }, seconds = Math.floor(Date.now()/1000), query = 'test') {
  const params = new URLSearchParams({ user: JSON.stringify(user), auth_date: String(seconds), query_id: query })
  const canonical = [...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n')
  params.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(bot).digest()).update(canonical).digest('hex'))
  return params.toString()
}
const config: AdminConfig = { origin:'https://admin.example', supabaseUrl:`https://${teaShopProjectRef}.supabase.co`, secretKey:'test-only', publishableKey:'test-only', emailOtpEnabled:true, sessionSecret:'a'.repeat(64), botToken:bot, trustedVercelProxy:true }
const authId = '00000000-0000-4000-8000-000000000001'
const strangerId = '00000000-0000-4000-8000-000000000002'
const browserAuth: BrowserAuth = {
  sendOtp: async()=>{},
  verifyOtp: async(email,code)=>{if(code!=='123456')throw new Error('PRIVATE_PROVIDER_ERROR');return email==='owner@example.test'?authId:strangerId},
}
function req(path: string, body?: unknown, cookie?: string, csrf?: string, origin = config.origin) {
  return new Request(`${config.origin}/api/admin/${path}`, { method:body===undefined?'GET':'POST',
    headers:{ 'x-vercel-forwarded-for':'203.0.113.1', ...(body===undefined?{}:{'content-type':'application/json',origin,'x-admin-request':'1'}), ...(cookie?{cookie}:{}), ...(csrf?{'x-csrf-token':csrf}:{}) },
    body:body===undefined?undefined:JSON.stringify(body) })
}
function cookieFrom(response: Response, name: string) {
  const value = response.headers.getSetCookie().find((part)=>part.startsWith(`${name}=`))!
  assert.ok(value);assert.match(value,/HttpOnly; Secure; SameSite=Strict/);assert.doesNotMatch(value,/Domain=/i)
  return value.split(';')[0]
}

test('Telegram: независимый Python HMAC-вектор, подпись, свежесть, numeric ID и неоднозначные параметры', () => {
  const vector = new URLSearchParams({auth_date:'1700000000',query_id:'vector',user:'{"id":101}',hash:'9875c4e6ce5f8d98c07a89ac2dbfb43593b3f165e7be3c5fb34a68d68b25548e'})
  assert.equal(verifyTelegramInitData(vector.toString(),bot,1700000050).telegramId,'101')
  const now=Math.floor(Date.now()/1000), valid=signed()
  assert.equal(verifyTelegramInitData(valid,bot,now).telegramId,'101')
  for(const bad of ['',valid.replace('101','102'),valid+'&hash='+'f'.repeat(64),valid+'&user='+encodeURIComponent('{"id":102}'),signed({id:101},now-301),signed({id:101},now+31),signed({id:'101'}),signed({id:0}),signed({id:Number.MAX_SAFE_INTEGER+1}),signed({username:'owner'})]){
    assert.throws(()=>verifyTelegramInitData(bad,bot,now),(e: unknown)=>!!e&&(e as AdminError).status===401)
  }
  assert.throws(()=>verifyTelegramInitData(valid,'different-bot',now))
  const reversed=new URLSearchParams([...new URLSearchParams(valid).entries()].reverse())
  assert.equal(verifyTelegramInitData(reversed.toString(),bot,now).replayHash,verifyTelegramInitData(valid,bot,now).replayHash)
})

test('нет конфигурации/не тот проект/production: fail closed 503 без доступа к БД', async () => {
  const env = { ADMIN_AUTH_ENABLED:'true', ADMIN_DEPLOYMENT_ENV:'preview', ADMIN_APP_ORIGIN:config.origin, SUPABASE_PROJECT_REF:teaShopProjectRef,
    SUPABASE_URL:config.supabaseUrl,SUPABASE_SECRET_KEY:'test-secret',SUPABASE_PUBLISHABLE_KEY:'test-publishable',ADMIN_SESSION_SECRET:config.sessionSecret }
  assert.ok(readAdminConfig(env))
  assert.equal(readAdminConfig(env)?.trustedVercelProxy,false)
  assert.equal(readAdminConfig({...env,VERCEL:'1'})?.trustedVercelProxy,true)
  for(const invalid of [{},{...env,VERCEL_ENV:'production'},{...env,SUPABASE_PROJECT_REF:'another-project'},{...env,SUPABASE_URL:'https://other.supabase.co'},{...env,ADMIN_APP_ORIGIN:'http://admin.example'},{...env,ADMIN_SESSION_SECRET:'short'},{...env,ADMIN_AUTH_ENABLED:'false'}]) assert.equal(readAdminConfig(invalid),null)
  for(const path of ['session','products','auth/telegram','orders']){
    const response=await createAdminHandler(null)(req(path,{initData:'PRIVATE'}))
    assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:{code:'ADMIN_NOT_CONFIGURED'}})
    assert.equal(response.headers.get('cache-control'),'no-store, private')
  }
})

test('Telegram-only config: OTP opt-in, publishable key не нужен, production всегда закрыт', () => {
  const env = { ADMIN_AUTH_ENABLED:'true', ADMIN_DEPLOYMENT_ENV:'preview', ADMIN_APP_ORIGIN:config.origin,
    SUPABASE_PROJECT_REF:teaShopProjectRef,SUPABASE_URL:config.supabaseUrl,SUPABASE_SECRET_KEY:'test-only',ADMIN_SESSION_SECRET:config.sessionSecret,TELEGRAM_BOT_TOKEN:bot }
  for (const flag of [undefined, '', 'false', 'TRUE', '1']) {
    const parsed=readAdminConfig({...env,ADMIN_EMAIL_OTP_ENABLED:flag})
    assert.ok(parsed);assert.equal(parsed.emailOtpEnabled,false);assert.equal(parsed.publishableKey,null)
  }
  assert.equal(readAdminConfig({...env,ADMIN_EMAIL_OTP_ENABLED:'true'}),null)
  assert.equal(readAdminConfig({...env,ADMIN_EMAIL_OTP_ENABLED:'true',SUPABASE_PUBLISHABLE_KEY:'test-only'})?.emailOtpEnabled,true)
  assert.equal(readAdminConfig({...env,VERCEL_ENV:'production'}),null)
})

test('OTP OFF: endpoints и SDK закрыты до body/rate/DB/провайдера, без challenge или session', async (t) => {
  let calls=0
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected network')})
  const disabled={...config,emailOtpEnabled:false,publishableKey:null}
  const clients=serverClients(disabled)
  const repository=new Proxy({} as typeof clients.repository,{get(){calls++;throw Error('Unexpected DB')}})
  const provider: BrowserAuth={sendOtp:async()=>{calls++},verifyOtp:async()=>{calls++;return authId}}
  const handler=createAdminHandler(disabled,repository,provider)
  for(const path of ['auth/browser/start','auth/browser/verify']) {
    for(const body of [{email:'owner@example.test',code:'12345678'},{},null]) {
      const result=await handler(req(path,body,`${challengeCookie}=old-challenge`))
      assert.equal(result.status,403);assert.deepEqual(await result.json(),{error:{code:'BROWSER_AUTH_DISABLED'}})
      assert.equal(result.headers.has('set-cookie'),false)
    }
  }
  await assert.rejects(clients.browserAuth.sendOtp('owner@example.test'),/BROWSER_AUTH_DISABLED/)
  await assert.rejects(clients.browserAuth.verifyOtp('owner@example.test','12345678'),/BROWSER_AUTH_DISABLED/)
  assert.equal(calls,0)
})

test('public auth/options: только флаги, no-store, без cookies/owner/DB; отказ конфигурации закрывает способы', async () => {
  for(const [settings,expected] of [
    [null,{telegram:false,emailOtp:false}],
    [{...config,emailOtpEnabled:false,publishableKey:null},{telegram:true,emailOtp:false}],
    [{...config,botToken:null},{telegram:false,emailOtp:true}],
  ] as const) {
    const handler=createAdminHandler(settings)
    const result=await handler(req('auth/options'))
    assert.equal(result.status,200);assert.deepEqual(await result.json(),expected)
    assert.equal(result.headers.has('set-cookie'),false);assert.equal(result.headers.has('access-control-allow-origin'),false)
    assert.equal(result.headers.get('cache-control'),'no-store, private')
  }
})

test('Telegram-only: без Auth user работают owner/probe/login/replay/CSRF/logout/revoke, чужой закрыт', async () => {
  const {db,repository,rpc}=await adminDatabase()
  try {
    await db.exec('set role service_role')
    const handler=createAdminHandler({...config,emailOtpEnabled:false,publishableKey:null},repository,browserAuth)
    assert.equal((await handler(req('auth/telegram',{initData:signed()}))).status,403)
    await rpc('teashop_admin_bootstrap_owner',['101',null])
    const owners=await db.query<{telegram_id:string;auth_user_id:null}>('select telegram_id::text,auth_user_id from admin_private.admin_users')
    assert.deepEqual(owners.rows,[{telegram_id:'101',auth_user_id:null}])
    await assert.rejects(rpc('teashop_admin_bootstrap_owner',['102',null]),/OWNER_ALREADY_BOOTSTRAPPED/)
    assert.equal((await handler(req('auth/telegram/probe',{initData:signed({id:102})}))).status,403)
    const ticket=signed({id:101},undefined,'telegram-only')
    const probe=await handler(req('auth/telegram/probe',{initData:ticket}))
    assert.equal(probe.status,200);assert.equal(probe.headers.has('set-cookie'),false)
    const login=await handler(req('auth/telegram',{initData:ticket}))
    assert.equal(login.status,200);const cookie=cookieFrom(login,sessionCookie), view=await login.json()
    assert.equal((await handler(req('auth/telegram',{initData:ticket}))).status,401)
    assert.equal((await handler(req('session',undefined,cookie))).status,200)
    assert.equal((await handler(req('logout',{},cookie))).status,403)
    assert.equal((await handler(req('logout',{},cookie,view.csrfToken,'https://other.example'))).status,403)
    await db.exec('update admin_private.admin_users set active=false')
    assert.equal((await handler(req('session',undefined,cookie))).status,401)
    await db.exec('update admin_private.admin_users set active=true')
    assert.equal((await handler(req('logout',{},cookie,view.csrfToken))).status,200)
    assert.equal((await handler(req('session',undefined,cookie))).status,401)
    await db.exec('reset role')
    assert.equal((await db.query<{count:number}>('select count(*)::int as count from auth.users')).rows[0].count,0)
  } finally {await db.close()}
})

test('SDK Auth-контракт: shouldCreateUser=false, проверка user сервером, токены не входят в ответ API', async (t) => {
  let verifyRejected=false, confirmed=true
  const calls: {path:string;body:Record<string,unknown>}[]=[]
  t.mock.method(globalThis,'fetch',async(input: RequestInfo | URL,init?: RequestInit)=>{
    const url=typeof input==='string'?input:input instanceof URL?input.href:input.url
    const path=new URL(url).pathname,body=typeof init?.body==='string'?JSON.parse(init.body):{}
    calls.push({path,body})
    if(path.endsWith('/otp'))return Response.json({user:null,session:null})
    if(path.endsWith('/verify'))return verifyRejected?Response.json({msg:'PRIVATE_PROVIDER_ERROR',code:'otp_expired'},{status:403}):Response.json({access_token:'test-access-token',refresh_token:'test-refresh-token',expires_in:3600,token_type:'bearer',user:{id:authId,email:'owner@example.test'}})
    if(path.endsWith('/user'))return Response.json({id:authId,email:'owner@example.test',email_confirmed_at:confirmed?'2026-10-28T00:00:00Z':null,user_metadata:{role:'owner'}})
    throw Error('Unexpected provider endpoint')
  })
  const {browserAuth:provider}=serverClients(config)
  await provider.sendOtp('owner@example.test');assert.equal(calls[0].body.create_user,false)
  assert.equal(await provider.verifyOtp('owner@example.test','123456'),authId)
  assert.ok(calls.some((r)=>r.path==='/auth/v1/user'))
  confirmed=false;await assert.rejects(provider.verifyOtp('owner@example.test','123456'),/BROWSER_AUTH_DENIED/)
  verifyRejected=true;await assert.rejects(provider.verifyOtp('owner@example.test','123456'),/BROWSER_AUTH_DENIED/)
})

test('сервер + SQL: bootstrap, Telegram owner/no-owner/replay, cookie fixation, CSRF, revocation, никакого CRUD/заказов', async () => {
  const { db, repository, rpc } = await adminDatabase()
  try {
    await db.query('insert into auth.users(id) values($1),($2)',[authId,strangerId])
    await db.exec('set role service_role')
    const handler=createAdminHandler(config,repository,browserAuth)
    assert.equal((await handler(req('auth/telegram',{initData:signed()}))).status,403)
    await rpc('teashop_admin_bootstrap_owner',['101',authId])
    await assert.rejects(rpc('teashop_admin_bootstrap_owner',['102',strangerId]),/OWNER_ALREADY_BOOTSTRAPPED/)
    assert.equal((await handler(req('auth/telegram',{initData:signed({id:102,username:'owner'})}))).status,403)
    assert.equal((await handler(req('products',{name:'Unauthorized'}))).status,401)
    const signedData=signed({id:101},undefined,'unique-ticket')
    const login=await handler(req('auth/telegram',{initData:signedData},`${sessionCookie}=${'Z'.repeat(43)}`))
    assert.equal(login.status,200)
    const session=cookieFrom(login,sessionCookie), view=await login.json()
    assert.notEqual(session,`${sessionCookie}=${'Z'.repeat(43)}`)
    assert.equal(view.admin.role,'owner');assert.equal(view.csrfToken.length,64)
    assert.equal((await handler(req('auth/telegram',{initData:signedData}))).status,401)
    const me=await handler(req('session',undefined,session));assert.equal(me.status,200)
    const capabilities=await handler(req('capabilities',undefined,session));assert.equal((await capabilities.json()).realOrdersEnabled,false)
    for(const resource of ['products','variants','categories','locations','images','orders','settings','admins']){
      assert.equal((await handler(req(resource,{},session))).status,403)
      assert.equal((await handler(req(resource,{},session,view.csrfToken))).status,501)
      assert.equal((await handler(req(resource,{},session,view.csrfToken,'https://attacker.example'))).status,403)
    }
    assert.equal((await db.query<{count:number}>('select count(*)::int as count from orders')).rows[0].count,0)
    assert.equal((await db.query<{count:number}>('select count(*)::int as count from products')).rows[0].count,0)
    await assert.rejects(db.query("update admin_private.admin_sessions set expires_at=expires_at+interval '1 hour'"),/SESSION_IMMUTABLE/)
    await db.exec('update admin_private.admin_users set active=false')
    assert.equal((await handler(req('session',undefined,session))).status,401)
    await db.exec('update admin_private.admin_users set active=true')
    assert.equal((await handler(req('logout',{},session,'wrong'))).status,403)
    const logout=await handler(req('logout',{},session,view.csrfToken));assert.equal(logout.status,200)
    assert.match(logout.headers.get('set-cookie')!,/Max-Age=0/)
    assert.equal((await handler(req('session',undefined,session))).status,401)
    await assert.rejects(db.exec('update admin_private.admin_sessions set revoked_at=null'),/SESSION_REVOKED/)
    await assert.rejects(db.exec('delete from admin_private.audit_events'),/AUDIT_IMMUTABLE/)
  } finally {await db.close()}
})

test('browser OTP: привязка к cookie/email, провайдер не выдаёт роль, одноразовость и фиксированный срок сессии', async () => {
  const { db, repository, rpc } = await adminDatabase()
  try {
    await db.query('insert into auth.users(id) values($1),($2)',[authId,strangerId]);await db.exec('set role service_role')
    await rpc('teashop_admin_bootstrap_owner',[null,authId])
    const handler=createAdminHandler(config,repository,browserAuth)
    const start=await handler(req('auth/browser/start',{email:'owner@example.test'}));assert.equal(start.status,200)
    const challenge=cookieFrom(start,challengeCookie)
    assert.equal((await handler(req('auth/browser/verify',{email:'owner@example.test',code:'123456'}))).status,401)
    assert.equal((await handler(req('auth/browser/verify',{email:'stranger@example.test',code:'123456'},challenge))).status,401)
    const login=await handler(req('auth/browser/verify',{email:'owner@example.test',code:'123456'},challenge));assert.equal(login.status,200)
    const session=cookieFrom(login,sessionCookie)
    assert.equal((await handler(req('auth/browser/verify',{email:'owner@example.test',code:'123456'},challenge))).status,401)
    assert.equal((await handler(req('session',undefined,session))).status,200)
    // Перепривязка владельца к другому Auth ID немедленно лишает старую сессию доступа.
    await db.query('update admin_private.admin_users set auth_user_id=$1',[strangerId])
    assert.equal((await handler(req('session',undefined,session))).status,401)
    await db.query('update admin_private.admin_users set auth_user_id=$1',[authId])
    const other=await handler(req('auth/browser/start',{email:'stranger@example.test'}));const otherCookie=cookieFrom(other,challengeCookie)
    assert.equal((await handler(req('auth/browser/verify',{email:'stranger@example.test',code:'123456'},otherCookie))).status,403)
    const rows=await db.query<{token_hash:string; expires_at:Date; created_at:Date}>('select token_hash,expires_at,created_at from admin_private.admin_sessions')
    assert.equal(rows.rows.length,1);assert.match(rows.rows[0].token_hash,/^[a-f0-9]{64}$/)
    assert.ok(!JSON.stringify(rows.rows).includes(session.split('=')[1]))
    assert.equal(new Date(rows.rows[0].expires_at).getTime()-new Date(rows.rows[0].created_at).getTime(),28800000)
  } finally {await db.close()}
})

test('атомарный replay и rate limit работают в БД, истёкшие/использованные challenges не принимаются', async () => {
  const { db, repository, rpc } = await adminDatabase()
  try {
    await rpc('teashop_admin_bootstrap_owner',['101',null])
    const replay='b'.repeat(64)
    const results=await Promise.all([repository.telegram('101',replay,'c'.repeat(64)),repository.telegram('101',replay,'d'.repeat(64))])
    assert.equal(results.filter((r)=>r&&'admin' in r).length,1)
    assert.equal(results.filter((r)=>r&&'error' in r).length,1)
    const rateKey=digest(config.sessionSecret,'rate','test')
    assert.deepEqual(await Promise.all(Array.from({length:6},()=>repository.rate(rateKey,5,600))),[true,true,true,true,true,false])
    const challenge='e'.repeat(64), emailHash='f'.repeat(64)
    await repository.challenge(challenge,emailHash)
    await db.query("update admin_private.auth_challenges set expires_at=now()-interval '1 second'")
    assert.equal(await repository.attempt(challenge,emailHash),false)
    assert.equal(await repository.browser(challenge,emailHash,authId,'1'.repeat(64)),null)
    const limited='3'.repeat(64)
    await repository.challenge(limited,emailHash)
    assert.deepEqual(await Promise.all(Array.from({length:6},()=>repository.attempt(limited,emailHash))),[true,true,true,true,true,false])
    // Подготовленный в прошлом сеанс: срок проверяется БД, а не часами браузера.
    await db.query("insert into admin_private.admin_sessions(token_hash,admin_id,kind,subject,created_at,expires_at) select $1,id,'telegram','101',now()-interval '9 hours',now()-interval '1 hour' from admin_private.admin_users",['2'.repeat(64)])
    assert.equal(await repository.session('2'.repeat(64)),null)
  } finally {await db.close()}
})

test('некорректные тела/кросс-сайт/ошибка backend не раскрывают данные и не создают сессию', async () => {
  const broken=new Proxy({} as Parameters<typeof createAdminHandler>[1] & object,{get:()=>async()=>{throw new Error('PRIVATE_SECRET_DATABASE')}})
  const handler=createAdminHandler(config,broken,browserAuth)
  const body='{"initData":"'+ 'x'.repeat(17000)+'"}'
  const huge=new Request(config.origin+'/api/admin/auth/telegram',{method:'POST',headers:{origin:config.origin,'x-admin-request':'1','content-type':'application/json'},body})
  assert.equal((await handler(huge)).status,413)
  assert.equal((await handler(req('auth/browser/start',{email:'owner@example.test'},undefined,undefined,'https://evil.example'))).status,403)
  const response=await handler(req('session',undefined,`${sessionCookie}=${'x'.repeat(43)}`))
  assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/PRIVATE|SECRET|DATABASE/)
  assert.equal(response.headers.has('access-control-allow-origin'),false)
  assert.equal(response.headers.has('set-cookie'),false)
})

test('Telegram probe: только подписанный активный owner, без сессии/cookie/replay и без расходования билета входа', async () => {
  const { db, repository, rpc } = await adminDatabase()
  try {
    await db.exec('set role service_role')
    const handler=createAdminHandler(config,repository,browserAuth), ticket=signed()
    assert.equal((await handler(req('auth/telegram/probe',{initData:ticket}))).status,403)
    await rpc('teashop_admin_bootstrap_owner',['101',null])
    for(const invalid of ['',signed({id:102}),ticket.replace('101','102'),signed({id:101},Math.floor(Date.now()/1000)-301)]) {
      assert.notEqual((await handler(req('auth/telegram/probe',{initData:invalid}))).status,200)
    }
    for(let i=0;i<2;i++) {
      const probe=await handler(req('auth/telegram/probe',{initData:ticket}))
      assert.equal(probe.status,200);assert.deepEqual(await probe.json(),{eligible:true});assert.equal(probe.headers.has('set-cookie'),false)
    }
    for(const table of ['admin_sessions','login_replays'])assert.equal((await db.query<{n:number}>(`select count(*)::int n from admin_private.${table}`)).rows[0].n,0)
    assert.equal((await handler(req('auth/telegram',{initData:ticket}))).status,200)
    await db.exec('update admin_private.admin_users set active=false')
    assert.equal((await handler(req('auth/telegram/probe',{initData:ticket}))).status,403)
  } finally {await db.close()}
})

test('SDK/API OTP: 429, временные/неизвестные 4xx и сеть не подтверждают отправку; неизвестный email не раскрывается', async (t) => {
  let providerStatus=429, providerCode='over_email_send_rate_limit', networkFailure=false
  t.mock.method(globalThis,'fetch',async()=>{
    if(networkFailure)throw new TypeError('PRIVATE_NETWORK_URL')
    return providerStatus===200?Response.json({user:null,session:null}):Response.json({msg:'PRIVATE_PROVIDER_EMAIL',code:providerCode},{status:providerStatus,headers:{'X-Supabase-Api-Version':'2024-01-01'}})
  })
  const { db, repository }=await adminDatabase()
  try {
    const {browserAuth:provider}=serverClients(config), handler=createAdminHandler(config,repository,provider)
    let source=10
    for(const [upstream,expected] of [[429,429],[503,503],[400,503],[403,503],[422,503],[0,503]]) {
      providerStatus=upstream;networkFailure=upstream===0
      const request=req('auth/browser/start',{email:'owner@example.test'})
      request.headers.set('x-vercel-forwarded-for',`203.0.113.${source++}`)
      const result=await handler(request)
      assert.equal(result.status,expected);assert.equal(result.headers.get('retry-after'),'60')
      assert.equal(result.headers.has('set-cookie'),false)
      assert.doesNotMatch(await result.text(),/accepted|PRIVATE|owner@|supabase/)
      assert.equal((await db.query<{n:number}>('select count(*)::int n from admin_private.auth_challenges')).rows[0].n,0)
    }
    networkFailure=false;providerStatus=422;providerCode='otp_disabled'
    const unknown=await handler(req('auth/browser/start',{email:'unknown@example.test'}))
    assert.equal(unknown.status,200);assert.deepEqual(await unknown.json(),{accepted:true});cookieFrom(unknown,challengeCookie)
    providerStatus=200
    const accepted=await handler(req('auth/browser/start',{email:'owner@example.test'}))
    assert.equal(accepted.status,200);assert.deepEqual(await accepted.json(),{accepted:true})
    const challenge=cookieFrom(accepted,challengeCookie)
    for(const [upstream,expected] of [[429,429],[503,503],[403,401]]) {
      providerStatus=upstream
      const result=await handler(req('auth/browser/verify',{email:'owner@example.test',code:'123456'},challenge))
      assert.equal(result.status,expected);assert.equal(result.headers.has('set-cookie'),false)
      assert.doesNotMatch(await result.text(),/PRIVATE|owner@|supabase/)
    }
    // Временный отказ не потребляет challenge; после восстановления его можно проверить снова.
    const restored=createAdminHandler(config,repository,browserAuth)
    const retry=await restored(req('auth/browser/verify',{email:'owner@example.test',code:'123456'},challenge))
    assert.equal(retry.status,403) // OTP прошёл; роль ещё не создана, обхода авторизации нет.
  } finally {await db.close()}
})

test('OTP flood: лимиты приложения изолированы по Vercel IP/challenge, не блокируют владельца с другого адреса', async () => {
  const { db, repository, rpc }=await adminDatabase()
  let sends=0,verifies=0
  const provider:BrowserAuth={sendOtp:async()=>{sends++},verifyOtp:async(email,code)=>{verifies++;return browserAuth.verifyOtp(email,code)}}
  function from(address:string,path:string,body:unknown,cookie?:string) {
    const request=req(path,body,cookie);request.headers.set('x-vercel-forwarded-for',address);return request
  }
  try {
    await db.query('insert into auth.users(id) values($1)',[authId]);await db.exec('set role service_role')
    await rpc('teashop_admin_bootstrap_owner',['101',authId])
    const handler=createAdminHandler(config,repository,provider)
    const start=await handler(from('198.51.100.1','auth/browser/start',{email:'owner@example.test'}))
    const ownerCookie=cookieFrom(start,challengeCookie)
    const attackerStart=await handler(from('198.51.100.2','auth/browser/start',{email:'owner@example.test'}))
    const attackerCookie=cookieFrom(attackerStart,challengeCookie)
    for(let i=0;i<50;i++) {
      const request=from('198.51.100.2','auth/browser/start',{email:`other${i}@example.test`})
      // Эти пользовательские заголовки не создают новый бюджет.
      request.headers.set('x-forwarded-for',`192.0.2.${i+1}`);request.headers.set('x-real-ip',`192.0.2.${i+1}`)
      const response=await handler(request)
      assert.equal(response.status,i<4?200:429)
    }
    assert.equal(sends,6)
    for(let i=0;i<12;i++) await handler(from('198.51.100.2','auth/browser/verify',{email:'owner@example.test',code:'000000'},attackerCookie))
    assert.equal(verifies,5)
    const ownerLogin=await handler(from('198.51.100.1','auth/browser/verify',{email:'owner@example.test',code:'123456'},ownerCookie))
    assert.equal(ownerLogin.status,200);cookieFrom(ownerLogin,sessionCookie)
    // Общего otp-global и блокировки по одному email больше нет.
    assert.equal((await handler(from('198.51.100.3','auth/browser/start',{email:'owner@example.test'}))).status,200)
    for(const address of ['', 'not-an-ip', '198.51.100.4, 198.51.100.5']) {
      assert.equal((await handler(from(address,'auth/browser/start',{email:'owner@example.test'}))).status,503)
    }
    assert.equal((await createAdminHandler({...config,trustedVercelProxy:false},repository,provider)(req('auth/browser/start',{email:'owner@example.test'}))).status,503)
    assert.equal(otpClientAddress(from('2001:db8::1','auth/browser/start',{}),true),otpClientAddress(from('2001:0db8:0:0::1','auth/browser/start',{}),true))
  } finally {await db.close()}
})
