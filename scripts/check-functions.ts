import ts from 'typescript'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Полная проверка графа типов API и emit в память; без env, сети и deployment. */
export function compileFunctions(root = process.cwd(), makeHost = ts.createCompilerHost) {
  const file = resolve(root, 'tsconfig.functions.json')
  const source = ts.readConfigFile(file, ts.sys.readFile)
  if (source.error) return { ok: false, diagnostics: [source.error], outputs: [] as string[] }
  const config = ts.parseJsonConfigFileContent(source.config, ts.sys, root, undefined, file)
  const options = { ...config.options, skipLibCheck: false, noEmit: false, noEmitOnError: true,
    outDir: resolve(root, '.cache/functions-check') }
  const host = makeHost(options)
  const outputs: string[] = []
  host.writeFile = (name) => { outputs.push(name) } // Ни одного файла сборки на диске.
  const program = ts.createProgram(config.fileNames, options, host)
  const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)]
  if (diagnostics.length) return { ok: false, diagnostics, outputs }
  const emitted = program.emit()
  diagnostics.push(...emitted.diagnostics)
  return { ok: !emitted.emitSkipped && diagnostics.length === 0 && outputs.some(name => name.endsWith('/api/admin.js')),
    diagnostics, outputs }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = compileFunctions()
  if (result.diagnostics.length) console.error(ts.formatDiagnostics(result.diagnostics, {
    getCanonicalFileName: p => p, getCurrentDirectory: () => process.cwd(), getNewLine: () => '\n',
  }))
  console.log(result.ok ? `FUNCTIONS_COMPILE_OK (${result.outputs.length} outputs in memory)` : 'FUNCTIONS_COMPILE_FAILED')
  if (!result.ok) process.exitCode = 1
}
