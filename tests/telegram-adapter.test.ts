import test from 'node:test'
import assert from 'node:assert/strict'
import { createTelegramAdapter, type TelegramWebApp } from '../src/platform/telegram/adapter.ts'

// Дубль только интерфейсного SDK: без поддельного initData, пользователя или авторизации.
function sdk(platform = 'ios', modern = true) {
  const listeners = new Map<string, Set<() => void>>()
  const calls: string[] = []
  const app: TelegramWebApp = {
    initData: '', platform, colorScheme: 'light', viewportStableHeight: 640,
    safeAreaInset: { top: 24, bottom: 16 }, contentSafeAreaInset: { top: 32, bottom: 8 },
    ready: () => { calls.push('ready') }, expand: () => { calls.push('expand') },
    isVersionAtLeast: () => modern,
    onEvent: (event, callback) => { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event)!.add(callback) },
    offEvent: (event, callback) => { listeners.get(event)?.delete(callback) },
  }
  return { app, calls, listeners, emit: (event: string) => listeners.get(event)?.forEach((callback) => callback()) }
}
function layout() {
  const values = new Map<string, string>()
  return { values, style: { setProperty: (key: string, value: string | null) => { values.set(key, value ?? '') }, removeProperty: (key: string) => { const old = values.get(key) ?? ''; values.delete(key); return old } } }
}

test('браузер без SDK и с обычным SDK platform=unknown остаётся браузером', () => {
  for (const app of [undefined, sdk('unknown').app]) {
    const adapter = createTelegramAdapter(() => app)
    const target = layout()
    assert.equal(adapter.isAvailable(), false)
    assert.equal(adapter.getTheme(), undefined)
    adapter.mount(target.style)()
    adapter.subscribeTheme(() => {})()
    assert.equal(target.values.size, 0)
  }
})

test('iOS/Android WebView с пустым initData определяется только как среда UI', () => {
  for (const platform of ['ios', 'android']) {
    const { app } = sdk(platform)
    const adapter = createTelegramAdapter(() => app)
    assert.equal(adapter.isAvailable(), true)
    assert.equal(app.initData, '')
    assert.equal('user' in adapter, false)
    assert.equal('isAuthenticated' in adapter, false)
  }
})

test('layout/expand после монтирования не повторяют ready; viewport и отступы обновляются событиями', () => {
  const target = layout()
  const host = sdk()
  const cleanup = createTelegramAdapter(() => host.app).mount(target.style)
  assert.deepEqual(host.calls, ['expand'])
  assert.equal(target.values.get('--app-viewport-height'), '640px')
  assert.equal(target.values.get('--telegram-safe-top'), '24px')
  assert.equal(target.values.get('--telegram-content-top'), '32px')
  host.app.viewportStableHeight = 720
  host.emit('viewportChanged')
  assert.equal(target.values.get('--app-viewport-height'), '720px')
  host.app.safeAreaInset = { left: 12, right: 12 }
  host.emit('safeAreaChanged')
  assert.equal(target.values.get('--telegram-safe-right'), '12px')
  host.app.contentSafeAreaInset = { bottom: 20 }
  host.emit('contentSafeAreaChanged')
  assert.equal(target.values.get('--telegram-content-bottom'), '20px')
  cleanup()
  assert.equal(target.values.size, 0)
  assert.ok([...host.listeners.values()].every((listeners) => !listeners.size))
})

test('тема Telegram меняется в обе стороны, подписка корректно снимается', () => {
  const host = sdk()
  const adapter = createTelegramAdapter(() => host.app)
  const observed: string[] = []
  const cleanup = adapter.subscribeTheme(() => observed.push(adapter.getTheme()!))
  host.app.colorScheme = 'dark'; host.emit('themeChanged')
  host.app.colorScheme = 'light'; host.emit('themeChanged')
  assert.deepEqual(observed, ['dark', 'light'])
  cleanup()
  host.emit('themeChanged')
  assert.equal(observed.length, 2)
})

test('старые клиенты без safe area/expand используют fallback, не подписываются на API 8', () => {
  const host = sdk('android', false)
  delete host.app.expand
  delete host.app.safeAreaInset
  delete host.app.contentSafeAreaInset
  delete host.app.viewportStableHeight
  const target = layout()
  const cleanup = createTelegramAdapter(() => host.app).mount(target.style)
  assert.deepEqual(host.calls, [])
  assert.deepEqual([...host.listeners.keys()], ['viewportChanged'])
  assert.equal(target.values.has('--app-viewport-height'), false)
  assert.equal(target.values.get('--telegram-safe-top'), '0px')
  cleanup()
})

test('неверные отступы/высота не создают некорректные CSS значения', () => {
  const host = sdk()
  host.app.safeAreaInset = { top: -10, left: NaN, bottom: Infinity }
  host.app.viewportStableHeight = NaN
  const target = layout()
  createTelegramAdapter(() => host.app).mount(target.style)()
  assert.equal(target.values.size, 0)
  const cleanup = createTelegramAdapter(() => host.app).mount(target.style)
  assert.equal(target.values.get('--telegram-safe-top'), '0px')
  assert.equal(target.values.get('--telegram-safe-bottom'), '0px')
  assert.equal(target.values.has('--app-viewport-height'), false)
  cleanup()
})
