import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { createTelegramAdapter, type TelegramWebApp } from '../src/platform/telegram/adapter.ts'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const telegramBootstrap = readFileSync(new URL('../public/telegram-bootstrap.js', import.meta.url), 'utf8')
const bootstrap = html.match(/<script id="startup-bootstrap">([\s\S]*?)<\/script>/)![1]

function launch(platform?: string) {
  const nodes = new Map(['startup', 'startup-title', 'startup-message', 'startup-code', 'root'].map((id) => [id, { textContent: '', hidden: false }]))
  const events = new Map<string, (event: object) => void>()
  const timers = new Map<number, () => void>()
  let calls = 0
  const app: TelegramWebApp = {
    initData: '', platform, colorScheme: 'light', ready: () => { calls++ },
    onEvent: () => {}, offEvent: () => {},
  }
  const win = {
    Telegram: platform ? { WebApp: app } : undefined,
    addEventListener: (event: string, callback: (event: object) => void) => events.set(event, callback),
    TeaShopStartup: undefined as TeaShopStartup | undefined,
  }
  const sdkScript = { onload: () => {}, onerror: () => {} }
  const context = vm.createContext({
    window: win,
    document: { getElementById: (id: string) => nodes.get(id), createElement: () => sdkScript, head: { appendChild() {} } },
    setTimeout: (callback: () => void, delay: number) => { timers.set(delay, callback); return delay },
    clearTimeout: (id: number) => timers.delete(id),
  })
  vm.runInContext(bootstrap, context)
  vm.runInContext(telegramBootstrap, context)
  return {
    loadSdk: () => sdkScript.onload(),
    failSdk: () => sdkScript.onerror(),
    app, win, boot: win.TeaShopStartup!, nodes, timers,
    calls: () => calls,
    code: () => nodes.get('startup-code')!.textContent,
    visible: () => !nodes.get('startup')!.hidden,
    emit: (event: string, value: object) => events.get(event)!(value),
  }
}

test('Telegram iOS: ready отправлен до React/layout/expand, один раз, с пустым initData', () => {
  const host = launch('ios')
  assert.equal(host.visible(), true)
  assert.equal(host.calls(), 0)
  host.loadSdk()
  assert.equal(host.calls(), 1)
  assert.match(host.code(), /APP: waiting · SDK: loaded · READY: sent/)
  host.boot.modules()
  host.boot.rendering()
  host.app.expand = () => { throw new Error('layout failure') }
  assert.throws(() => createTelegramAdapter(() => host.app).mount({ setProperty() {}, removeProperty: () => '' }))
  host.boot.reactFailed()
  host.loadSdk()
  host.boot.mounted()
  assert.equal(host.calls(), 1)
  assert.equal(host.visible(), true)
  assert.match(host.code(), /react-error/)
  assert.equal(host.nodes.get('root')!.hidden, true)
})

test('обычный браузер с официальным SDK (platform=unknown) запускается; ready не определяет UI/права', () => {
  const host = launch('unknown')
  host.loadSdk()
  assert.equal(createTelegramAdapter(() => host.app).isAvailable(), false)
  host.boot.modules()
  assert.equal(host.boot.rendering(), true)
  host.boot.mounted()
  assert.equal(host.visible(), false)
  assert.equal(host.timers.size, 0)
})

test('SDK не загрузился: React может открыться в браузерном режиме с видимым предупреждением SDK', () => {
  const host = launch()
  let settled = false
  host.boot.whenSdkSettled(() => { settled = true })
  assert.equal(settled, false)
  host.failSdk()
  assert.equal(settled, true)
  host.boot.rendering()
  host.boot.mounted()
  assert.equal(host.calls(), 0)
  assert.equal(host.visible(), true)
  assert.equal(host.nodes.get('root')!.hidden, false)
  assert.match(host.code(), /APP: ready · SDK: load-error · READY: waiting/)
})

test('зависший SDK имеет срок ожидания; поздний SDK не вызывает ready в цикле', () => {
  const host = launch('ios')
  let count = 0
  host.boot.whenSdkSettled(() => count++)
  host.timers.get(8000)!()
  assert.equal(count, 1)
  assert.match(host.code(), /SDK: timeout/)
  host.loadSdk()
  host.loadSdk()
  assert.equal(host.calls(), 1)
  assert.equal(count, 1)
  assert.match(host.code(), /SDK: timeout · READY: sent/)
})

test('ошибка ready различима и блокирует запуск без повторных вызовов', () => {
  const host = launch('ios')
  let attempts = 0
  host.app.ready = () => { attempts++; throw new Error('private content') }
  host.loadSdk()
  host.loadSdk()
  assert.equal(attempts, 1)
  assert.equal(host.boot.rendering(), false)
  assert.match(host.code(), /telegram-ready-error · SDK: loaded · READY: error/)
  assert.doesNotMatch(host.code(), /private/)
})

test('сбой загрузки/evaluation модулей React сохраняет fallback, даже если позже приходит mounted', () => {
  const host = launch('ios')
  host.loadSdk()
  host.boot.modules()
  host.boot.moduleFailed()
  host.boot.mounted()
  assert.match(host.code(), /APP: module-error · SDK: loaded · READY: sent/)
  assert.equal(host.visible(), true)
})

test('неподдерживаемый/незагруженный entry JS заканчивается fallback по таймеру', () => {
  const host = launch('ios')
  host.loadSdk()
  host.timers.get(20000)!()
  assert.equal(host.boot.rendering(), false)
  assert.match(host.code(), /startup-timeout/)
  assert.equal(host.visible(), true)
})

test('load errors, исключения и rejection различимы, данные ошибки не читаются', () => {
  for (const [event, target, code] of [
    ['error', { tagName: 'SCRIPT' }, 'script-load-error'],
    ['error', { tagName: 'LINK', rel: 'stylesheet' }, 'style-load-error'],
    ['error', undefined, 'javascript-error'],
    ['unhandledrejection', undefined, 'unhandled-rejection'],
  ] as const) {
    const host = launch('ios')
    host.loadSdk()
    host.emit(event, {
      target: target ?? host.win,
      get message() { throw new Error('must not read error data') },
      get reason() { throw new Error('must not read rejection data') },
    })
    assert.match(host.code(), new RegExp(code))
    assert.equal(host.visible(), true)
  }
})

test('ошибка ресурса SDK не помечается как сбой React; ошибки картинок не останавливают приложение', () => {
  const host = launch()
  host.emit('error', { target: { id: 'telegram-sdk', tagName: 'SCRIPT' } })
  assert.match(host.code(), /APP: waiting · SDK: load-error/)
  host.emit('error', { target: { tagName: 'IMG' } })
  assert.equal(host.boot.rendering(), true)
})
