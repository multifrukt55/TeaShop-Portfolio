import test from 'node:test'
import assert from 'node:assert/strict'
import { uploadPhoto } from '../src/app/admin-photo-transport.ts'
import type { PhotoJob } from '../src/app/admin-photo-queue.ts'

test('XHR: progress, explicit non-overwrite, duplicate/lost-response recovery, failure and cancellation', async () => {
  const original = globalThis.XMLHttpRequest
  let status = 200, mode = 'load', aborted = false, responseText = ''
  const headers: Record<string, string> = {}, progress: number[] = []
  class FakeXHR {
    upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
    status = status; responseText = responseText; timeout = 0; withCredentials = false
    onload?: () => void; onerror?: () => void; onabort?: () => void; ontimeout?: () => void
    open(method: string) { assert.equal(method, 'PUT') }
    setRequestHeader(name: string, value: string) { headers[name] = value }
    send() { assert.equal(this.withCredentials, false); this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 }); queueMicrotask(() => { if (mode === 'load') this.onload?.(); else if (mode === 'error') this.onerror?.() }) }
    abort() { aborted = true; this.onabort?.() }
  }
  globalThis.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest
  const job: PhotoJob = { id: 'local-only', src: '', file: new File(['bytes'], 'local.jpg', { type: 'image/jpeg' }), stage: 'upload', checkpoint: 'reserved', progress: 0, error: '', uploadUrl: 'https://local.invalid/capability' }
  try {
    await uploadPhoto(job, new AbortController().signal, value => progress.push(value))
    assert.equal(headers['x-upsert'], 'false'); assert.deepEqual(progress, [50])
    status = 409; await uploadPhoto(job, new AbortController().signal, () => {})
    status = 400; await assert.rejects(uploadPhoto(job, new AbortController().signal, () => {}), /UPLOAD_FAILED/)
    responseText = JSON.stringify({ error: 'InvalidJWT', message: 'jwt expired' }); await assert.rejects(uploadPhoto(job, new AbortController().signal, () => {}), /UPLOAD_CAPABILITY_INVALID/)
    mode = 'error'; await assert.rejects(uploadPhoto(job, new AbortController().signal, () => {}), /UPLOAD_NETWORK/)
    mode = 'hang'; const controller = new AbortController(), promise = uploadPhoto(job, controller.signal, () => {}); await Promise.resolve(); controller.abort()
    await assert.rejects(promise, { name: 'AbortError' }); assert.equal(aborted, true)
  } finally { globalThis.XMLHttpRequest = original }
})
