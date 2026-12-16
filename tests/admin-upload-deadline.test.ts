import test from 'node:test'
import assert from 'node:assert/strict'
import { PhotoQueue, type PhotoActions, type PhotoJob } from '../src/app/admin-photo-queue.ts'
import { uploadPhoto } from '../src/app/admin-photo-transport.ts'
import { photoUploadTimeouts } from '../src/app/admin-upload-deadline.ts'

async function flush() { for (let i = 0; i < 30; i++) await Promise.resolve() }
class ControlledXHR {
  static instances: ControlledXHR[] = []
  upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
  status = 200; responseText = ''; timeout = 0; withCredentials = false; aborted = false
  onload?: () => void; onerror?: () => void; onabort?: () => void; ontimeout?: () => void
  constructor() { ControlledXHR.instances.push(this) }
  open(method: string) { assert.equal(method, 'PUT') }
  setRequestHeader(name: string, value: string) { if (name === 'x-upsert') assert.equal(value, 'false') }
  send() {}
  abort() { this.aborted = true; this.onabort?.() }
  bytes(loaded: number, total = 10485760) { this.upload.onprogress?.({ lengthComputable: true, loaded, total }) }
}
const file = (mime: string) => new File([new Uint8Array(10485760)], 'near-limit', { type: mime })
function fixture(mime = 'image/jpeg') {
  ControlledXHR.instances = []
  const reserves = new Set<string>()
  const actions: PhotoActions = { preview: async () => 'blob:preview', reserve: async job => { reserves.add(job.id); return 'https://local.invalid/signed' }, upload: (job, signal, progress, report) => uploadPhoto(job, signal, progress, photoUploadTimeouts, report),
    finalize: async job => ({ id: job.id, displayUrl: '/display' }), display: async () => 'blob:confirmed', revoke: () => {} }
  const queue = new PhotoQueue(actions, [{ id: 'existing-ready', displayUrl: '/existing' }])
  queue.add([file(mime)])
  return { queue, reserves, xhr: () => ControlledXHR.instances.at(-1)!, job: () => queue.snapshot()[1] }
}
test('queue + real XHR adapter: 10 MiB JPEG/PNG/WebP progress beyond 45 seconds survives BOTH timers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const original = globalThis.XMLHttpRequest; globalThis.XMLHttpRequest = ControlledXHR as unknown as typeof XMLHttpRequest
  try { for (const mime of ['image/jpeg', 'image/png', 'image/webp']) {
    const f = fixture(mime)
    try {
      await flush(); assert.equal(f.job().stage, 'upload'); assert.equal(f.xhr().timeout, 600000)
      // Progress can be below one rounded percent: byte movement must reset idle.
      for (let i = 1; i <= 4; i++) { t.mock.timers.tick(30000); f.xhr().bytes(i); await flush(); assert.equal(f.job().stage, 'upload'); assert.equal(f.xhr().aborted, false) }
      f.xhr().bytes(10485760); f.xhr().onload?.(); await flush()
      assert.equal(f.job().stage, 'ready'); assert.equal(f.queue.snapshot()[0].stage, 'ready'); assert.equal(f.reserves.size, 1)
    } finally { f.queue.dispose() }
  } } finally { globalThis.XMLHttpRequest = original }
})
test('queue + XHR: idle, network failure, cancellation and same-ID manual retry preserve ready photos', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const original = globalThis.XMLHttpRequest; globalThis.XMLHttpRequest = ControlledXHR as unknown as typeof XMLHttpRequest
  try { for (const mode of ['idle', 'network', 'cancel'] as const) {
    const f = fixture()
    try {
      await flush(); const id = f.job().id, first = f.xhr()
      if (mode === 'idle') { t.mock.timers.tick(44999); first.bytes(0); await flush(); assert.equal(f.job().stage, 'upload'); t.mock.timers.tick(1) }
      if (mode === 'network') first.onerror?.()
      if (mode === 'cancel') f.queue.cancel(id)
      await flush(); assert.equal(f.job().stage, mode === 'cancel' ? 'cancelled' : 'error')
      if (mode === 'idle') assert.match(f.job().error, /Нет прогресса/)
      first.onload?.(); await flush(); assert.notEqual(f.job().stage, 'ready')
      f.queue.retry(id); await flush(); f.xhr().bytes(10485760); f.xhr().onload?.(); await flush()
      assert.equal(f.job().id, id); assert.equal(f.job().stage, 'ready'); assert.equal(f.reserves.size, 1); assert.equal(f.queue.snapshot()[0].stage, 'ready')
    } finally { f.queue.dispose() }
  } } finally { globalThis.XMLHttpRequest = original }
})
test('queue hard limit remains ten minutes even with increasing byte progress', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const original = globalThis.XMLHttpRequest; globalThis.XMLHttpRequest = ControlledXHR as unknown as typeof XMLHttpRequest
  const f = fixture()
  try {
    await flush()
    for (let i = 1; i < 20; i++) { t.mock.timers.tick(30000); f.xhr().bytes(i); await flush(); assert.equal(f.job().stage, 'upload') }
    t.mock.timers.tick(30000); await flush(); assert.equal(f.job().stage, 'error'); assert.match(f.job().error, /предельный срок/); assert.equal(f.xhr().aborted, true)
  } finally { f.queue.dispose(); globalThis.XMLHttpRequest = original }
})
test('XHR alone enforces idle and total limits without relying on the queue', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const original = globalThis.XMLHttpRequest; globalThis.XMLHttpRequest = ControlledXHR as unknown as typeof XMLHttpRequest
  const job: PhotoJob = { id: 'synthetic', src: '', file: file('image/jpeg'), stage: 'upload', checkpoint: 'reserved', progress: 0, error: '', uploadUrl: 'https://local.invalid/signed' }
  try {
    const idle = assert.rejects(uploadPhoto(job, new AbortController().signal, () => {}), /PHOTO_UPLOAD_IDLE/); await flush(); t.mock.timers.tick(45000); await idle
    const total = assert.rejects(uploadPhoto(job, new AbortController().signal, () => {}), /PHOTO_UPLOAD_LIMIT/); await flush()
    for (let i = 1; i < 20; i++) { t.mock.timers.tick(30000); ControlledXHR.instances.at(-1)!.bytes(i); await flush() }
    t.mock.timers.tick(30000); await total
    assert.equal(ControlledXHR.instances.at(-1)!.timeout, photoUploadTimeouts.totalMs)
  } finally { globalThis.XMLHttpRequest = original }
})
