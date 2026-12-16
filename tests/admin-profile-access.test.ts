import test from 'node:test'
import assert from 'node:assert/strict'
import { loadProfileAccess, preloadProfileAccess, takeProfileAccess } from '../src/app/admin-profile-access.ts'
import { request } from '../src/app/admin-api.ts'

test('profile preflight: no permission before server result; one-use preload and fresh revocation check', async () => {
  const original = globalThis.fetch
  let calls = 0, revoked = false
  globalThis.fetch = async () => { calls++; return revoked ? Response.json({ error: { code: 'ADMIN_SESSION_REQUIRED' } }, { status: 401 }) : Response.json({ admin: { role: 'owner', id: 'synthetic-owner' }, csrfToken: 'synthetic' }) }
  try {
    preloadProfileAccess()
    assert.equal((await takeProfileAccess()).state, 'authorized'); assert.equal(calls, 1)
    revoked = true
    assert.equal((await takeProfileAccess()).state, 'login'); assert.equal(calls, 2)
    assert.equal((await loadProfileAccess()).state, 'login')
  } finally { globalThis.fetch = original }
})
test('profile: only a successful signed-data server probe produces eligible; buyer stays hidden', async () => {
  const fetcher = globalThis.fetch, descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { value: { Telegram: { WebApp: { initData: 'synthetic-signed-data' } } }, configurable: true })
  let allowed = false
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/session')) return Response.json({ error: { code: 'ADMIN_SESSION_REQUIRED' } }, { status: 401 })
    assert.equal(String(input).endsWith('/auth/access'), true); assert.equal(init?.method, 'POST')
    return allowed ? Response.json({ state: 'eligible' }) : Response.json({ error: { code: 'OWNER_REQUIRED' } }, { status: 403 })
  }
  try { assert.equal((await loadProfileAccess()).state, 'login'); allowed = true; assert.equal((await loadProfileAccess()).state, 'eligible') }
  finally { globalThis.fetch = fetcher; if (descriptor) Object.defineProperty(globalThis, 'window', descriptor); else Reflect.deleteProperty(globalThis, 'window') }
})
test('API deadline: hung JSON body and ignored AbortController settle; no second request', async () => {
  const original = globalThis.fetch; let count = 0
  globalThis.fetch = async () => { count++; return { json: () => new Promise(() => {}), ok: true } as unknown as Response }
  try { await assert.rejects(request('session', undefined, undefined, undefined, 5), /PHOTO_TIMEOUT/); assert.equal(count, 1) }
  finally { globalThis.fetch = original }
})
test('profile: HTTP 200 without a verified owner identity never exposes the entry', async () => {
  const original = globalThis.fetch
  try {
    for (const body of [{}, { admin: { role: 'buyer' } }, { role: 'owner' }]) {
      globalThis.fetch = async () => Response.json(body)
      assert.equal((await loadProfileAccess()).state, 'login')
    }
  } finally { globalThis.fetch = original }
})
test('profile: completed preload is revalidated before showing the entry after revocation', async () => {
  const original = globalThis.fetch; let calls = 0, revoked = false
  globalThis.fetch = async () => { calls++; return revoked ? Response.json({ error: { code: 'ADMIN_SESSION_REQUIRED' } }, { status: 401 }) : Response.json({ admin: { role: 'owner' } }) }
  try {
    await preloadProfileAccess(); revoked = true
    assert.equal((await takeProfileAccess()).state, 'login'); assert.equal(calls, 2)
  } finally { globalThis.fetch = original }
})
