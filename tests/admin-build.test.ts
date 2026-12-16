import test from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

test('скомпилированный ESM entry API исполняется Node и возвращает безопасный503 без TS resolver', async () => {
  const root=process.cwd()
  await mkdir(resolve(root,'.cache'),{recursive:true})
  const out=await mkdtemp(resolve(root,'.cache/admin-build-'))
  try {
    const source=ts.readConfigFile(resolve(root,'tsconfig.json'),ts.sys.readFile)
    const config=ts.parseJsonConfigFileContent(source.config,ts.sys,root)
    const program=ts.createProgram([resolve(root,'api/admin.ts')],{...config.options,noEmit:false,rootDir:root,outDir:out})
    const diagnostics=ts.getPreEmitDiagnostics(program)
    assert.equal(diagnostics.length,0,ts.formatDiagnosticsWithColorAndContext(diagnostics,{getCanonicalFileName:(p)=>p,getCurrentDirectory:()=>root,getNewLine:()=> '\n'}))
    assert.equal(program.emit().emitSkipped,false)
    const entry=pathToFileURL(resolve(out,'api/admin.js')).href
    const script=`import {GET,POST} from ${JSON.stringify(entry)};
      for(const handler of [GET,POST]){const r=await handler(new Request('https://test.example/api/admin/session'));if(r.status!==503)throw Error('Expected503');const data=await r.json();if(data.error.code!=='ADMIN_NOT_CONFIGURED')throw Error('Unsafe response')}
      let r=await GET(new Request('https://test.example/api/admin/auth/options'));if(r.status!==200||JSON.stringify(await r.json())!==JSON.stringify({telegram:false,emailOtp:false})||r.headers.has('set-cookie'))throw Error('Unsafe options');
      Object.assign(process.env,{ADMIN_AUTH_ENABLED:'true',ADMIN_EMAIL_OTP_ENABLED:'false',ADMIN_DEPLOYMENT_ENV:'preview',VERCEL_ENV:'preview',ADMIN_APP_ORIGIN:'https://test.example',SUPABASE_PROJECT_REF:'portfolio-example',SUPABASE_URL:'https://portfolio-example.supabase.co',SUPABASE_SECRET_KEY:'test-only',SUPABASE_PUBLISHABLE_KEY:'',ADMIN_SESSION_SECRET:'a'.repeat(64),TELEGRAM_BOT_TOKEN:'test-only'});
      globalThis.fetch=async()=>{throw Error('Unexpected network')};
      for(const path of ['start','verify']){r=await POST(new Request('https://test.example/api/admin/auth/browser/'+path,{method:'POST'}));if(r.status!==403||(await r.json()).error.code!=='BROWSER_AUTH_DISABLED'||r.headers.has('set-cookie'))throw Error('OTP must be disabled')}
      console.log('API_ESM_OK')`
    const output=execFileSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',env:{...process.env,ADMIN_AUTH_ENABLED:'false'}})
    assert.equal(output.trim(),'API_ESM_OK')
  } finally {await rm(out,{recursive:true,force:true})}
})
