import test from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { resolve, sep } from 'node:path'
import { compileFunctions } from '../scripts/check-functions.ts'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'

test('Vercel host без realpath: прямая auth-js восстанавливает унаследованные методы', () => {
  const root = process.cwd()
  const source = ts.readConfigFile(resolve(root, 'tsconfig.functions.json'), ts.sys.readFile)
  const config = ts.parseJsonConfigFileContent(source.config, ts.sys, root, undefined, resolve(root, 'tsconfig.functions.json'))
  const entry = resolve(root, 'server/admin/repository.ts')
  const directAuth = resolve(root, 'node_modules/@supabase/auth-js')
  const hidden = (name: string) => name === directAuth || name.startsWith(directAuth + sep)
  const diagnostics = (hideDirectAuth: boolean) => {
    const host = ts.createCompilerHost(config.options)
    delete host.realpath
    if (hideDirectAuth) {
      const exists = host.fileExists, directory = host.directoryExists!
      host.fileExists = name => !hidden(name) && exists(name)
      host.directoryExists = name => !hidden(name) && directory(name)
    }
    const program = ts.createProgram([entry], config.options, host)
    // Vercel Functions запрашивает semantic diagnostics компилируемого файла.
    // Весь граф .d.ts отдельно проверяется compileFunctions с skipLibCheck=false.
    return program.getSemanticDiagnostics(program.getSourceFile(entry)!)
  }
  const broken = diagnostics(true)
  assert.deepEqual(broken.map(d => d.code), [2339, 2339, 2339])
  for (const method of ['signInWithOtp', 'verifyOtp', 'getUser']) {
    assert.ok(broken.some(d => ts.flattenDiagnosticMessageText(d.messageText, '\n').includes(`'${method}'`)))
  }
  assert.deepEqual(diagnostics(false), [])
})

test('API компилируется целиком, включая библиотеки, без пропущенных диагностик', () => {
  const result = compileFunctions()
  assert.equal(result.ok, true, ts.formatDiagnostics(result.diagnostics, {
    getCanonicalFileName: p => p, getCurrentDirectory: () => process.cwd(), getNewLine: () => '\n',
  }))
  assert.ok(result.outputs.some(name => name.endsWith('/api/admin.js')))
})

test('ошибка типа останавливает компиляцию функции до emit', () => {
  const result = compileFunctions(process.cwd(), options => {
    assert.equal(options.skipLibCheck, false)
    assert.equal(options.noEmitOnError, true)
    const host = ts.createCompilerHost(options), read = host.readFile
    host.readFile = name => {
      const source = read(name)
      return name === resolve('api/admin.ts') ? `${source}\nconst broken: string = 42; void broken;\n` : source
    }
    return host
  })
  assert.equal(result.ok, false)
  assert.ok(result.diagnostics.some(d => d.code === 2322))
  assert.deepEqual(result.outputs, [])
})

test('ошибка декларации зависимости также блокирует emit, skipLibCheck не скрывает её', () => {
  const result = compileFunctions(process.cwd(), options => {
    const host = ts.createCompilerHost(options), read = host.readFile
    host.readFile = name => {
      const source = read(name)
      return name.endsWith('/@supabase/supabase-js/dist/index.d.mts')
        ? `${source}\nexport interface BrokenDependency extends MissingDependencyType {}\n` : source
    }
    return host
  })
  assert.equal(result.ok, false)
  assert.ok(result.diagnostics.some(d => d.code === 2304 && ts.flattenDiagnosticMessageText(d.messageText, '\n').includes('MissingDependencyType')))
  assert.deepEqual(result.outputs, [])
})

test('CLI компиляции возвращает exit 1 при ошибке типа (контракт CI)', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'teashop-functions-failure-'))
  try {
    await mkdir(resolve(root, 'api'))
    await writeFile(resolve(root, 'api/admin.ts'), 'export const broken: string = 42;\n')
    await writeFile(resolve(root, 'tsconfig.functions.json'), JSON.stringify({
      compilerOptions: { target: 'ES2022', module: 'ESNext', types: [], strict: true }, include: ['api/*.ts'],
    }))
    const child = spawnSync(process.execPath, ['--experimental-strip-types', resolve('scripts/check-functions.ts')], {
      cwd: root, encoding: 'utf8', env: { ...process.env },
    })
    assert.equal(child.status, 1)
    assert.match(child.stderr, /TS2322/)
    assert.match(child.stdout, /FUNCTIONS_COMPILE_FAILED/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
