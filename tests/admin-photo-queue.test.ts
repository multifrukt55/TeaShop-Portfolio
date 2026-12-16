import test from 'node:test'
import assert from 'node:assert/strict'
import { PhotoQueue, type PhotoActions, type PhotoJob } from '../src/app/admin-photo-queue.ts'
import { deadline } from '../src/app/admin-request-deadline.ts'

const files = (count: number) => Array.from({ length: count }, (_, i) => new File(['synthetic'], `${i}.jpg`, { type: 'image/jpeg' }))
async function wait(predicate: () => boolean) { for (let i = 0; i < 1000; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 2)) } assert.fail('Queue did not settle') }
function fixture(timeout = 100) {
  const reserved = new Set<string>(), uploaded = new Set<string>(), finalized = new Set<string>(), calls: string[] = [], revoked: string[] = []
  const actions: PhotoActions = {
    preview: async file => `blob:preview-${file.name}`,
    reserve: async job => { reserved.add(job.id); calls.push(`reserve:${job.id}`); return 'https://local.invalid/signed' },
    upload: async (job, _signal, progress) => { uploaded.add(job.id); calls.push(`upload:${job.id}`); progress(50); progress(100) },
    finalize: async job => { finalized.add(job.id); calls.push(`finalize:${job.id}`); return { id: job.id, displayUrl: '/api/admin/images/'+job.id+'/display' } },
    display: async photo => `blob:server-${photo.id}`,
    revoke: url => { revoked.push(url) },
  }
  const queue = new PhotoQueue(actions, [], true, timeout, { idleMs: timeout, totalMs: timeout * 4 })
  return { actions, queue, calls, reserved, uploaded, finalized, revoked }
}
test('photo queue: 1/2/3/10 files complete sequentially with independent progress and stable IDs', async () => {
  for (const count of [1, 2, 3, 10]) {
    const f = fixture(), snapshots: PhotoJob[][] = []
    f.queue.subscribe(rows => snapshots.push(rows))
    try {
      f.queue.add(files(count)); const ids = f.queue.snapshot().map(row => row.id)
      await wait(() => f.queue.snapshot().every(row => row.stage === 'ready'))
      assert.deepEqual(f.queue.snapshot().map(row => row.id), ids)
      assert.equal(f.reserved.size, count); assert.equal(f.uploaded.size, count); assert.equal(f.finalized.size, count)
      assert.equal(f.calls.length, count * 3)
      assert.equal(snapshots.some(rows => rows.some(row => row.progress === 50)), true)
      if (count > 1) assert.equal(snapshots.some(rows => rows[0].stage === 'ready' && rows.at(-1)!.stage === 'queued'), true)
      assert.equal(f.queue.snapshot().every(row => row.src.startsWith('blob:server-') && !row.file && !row.uploadUrl), true)
    } finally { f.queue.dispose() }
  }
})
test('photo queue: hanging second PUT times out even when transport ignores abort; third still completes', async () => {
  const f = fixture(15), upload = f.actions.upload
  let hang = true, blocked: string | undefined
  f.actions.upload = async (job, signal, progress) => {
    if (job.file?.name === '1.jpg' && hang) { blocked = job.id; return new Promise(() => {}) }
    return upload(job, signal, progress)
  }
  try {
    f.queue.add(files(3)); await wait(() => f.queue.snapshot()[2].stage === 'ready')
    const rows = f.queue.snapshot(); assert.equal(rows[0].stage, 'ready'); assert.equal(rows[1].stage, 'error'); assert.match(rows[1].error, /Нет прогресса/)
    hang = false; f.queue.retry(blocked!); await wait(() => f.queue.snapshot().every(row => row.stage === 'ready'))
    assert.equal(f.reserved.size, 3); assert.equal(f.calls.filter(c => c === `reserve:${blocked}`).length, 1)
  } finally { f.queue.dispose() }
})
test('photo queue: cancellation preserves other jobs; retry keeps reservation ID', async () => {
  const f = fixture(), upload = f.actions.upload
  let block = true, sawAbort = false
  f.actions.upload = (job, signal, progress) => {
    if (job.file?.name !== '0.jpg' || !block) return upload(job, signal, progress)
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => { sawAbort = true; reject(Error('aborted')) }, { once: true }))
  }
  try {
    f.queue.add(files(3)); await wait(() => f.queue.snapshot()[0].stage === 'upload')
    const id = f.queue.snapshot()[0].id; f.queue.cancel(id)
    await wait(() => f.queue.snapshot()[2].stage === 'ready')
    assert.equal(sawAbort, true); assert.equal(f.queue.snapshot()[0].stage, 'cancelled')
    block = false; f.queue.retry(id); await wait(() => f.queue.snapshot()[0].stage === 'ready')
    assert.equal(f.reserved.size, 3); assert.equal(f.calls.filter(c => c === `reserve:${id}`).length, 1)
  } finally { f.queue.dispose() }
})
test('photo queue: lost reserve/PUT/finalize responses retry the same immutable photo, no new IDs', async () => {
  for (const stage of ['reserve', 'upload', 'finalize'] as const) {
    const f = fixture(); const original = f.actions[stage]; let fail = true
    // Assign each typed operation explicitly to keep the transport contract checked.
    if (stage === 'reserve') {
      const run = original as PhotoActions['reserve']
      f.actions.reserve = async (job, signal) => { const value = await run(job, signal); if (fail) { fail = false; throw Error('lost') } return value }
    } else if (stage === 'upload') {
      const run = original as PhotoActions['upload']
      f.actions.upload = async (job, signal, progress) => { await run(job, signal, progress); if (fail) { fail = false; throw Error('lost') } }
    } else {
      const run = original as PhotoActions['finalize']
      f.actions.finalize = async (job, signal) => { const value = await run(job, signal); if (fail) { fail = false; throw Error('lost') } return value }
    }
    try {
      f.queue.add(files(1)); const id = f.queue.snapshot()[0].id
      await wait(() => f.queue.snapshot()[0].stage === 'error'); f.queue.retry(id)
      await wait(() => f.queue.snapshot()[0].stage === 'ready')
      assert.equal(f.queue.snapshot()[0].id, id); assert.equal(f.reserved.size, 1); assert.equal(f.uploaded.size, 1); assert.equal(f.finalized.size, 1)
      if (stage === 'finalize') assert.equal(f.calls.filter(c => c.startsWith('upload:')).length, 1)
    } finally { f.queue.dispose() }
  }
})
test('photo queue: leave disposes work, no late callbacks and no server deletion', async () => {
  const f = fixture(), notices: PhotoJob[][] = []; let aborted = false
  f.actions.reserve = (_job, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => { aborted = true; reject(Error('abort')) }))
  f.queue.subscribe(rows => notices.push(rows)); f.queue.add(files(3)); await wait(() => f.queue.snapshot()[0].stage === 'reserve')
  const count = notices.length; f.queue.dispose(); await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(aborted, true); assert.equal(notices.length, count); assert.equal(f.revoked.length, 1); assert.equal(f.uploaded.size, 0)
})
test('photo queue: reorder/cancel restores only order, preserving completed states', async () => {
  const f = fixture()
  try {
    f.queue.add(files(3)); const ids = f.queue.snapshot().map(row => row.id)
    f.queue.move(ids[0], 2); await wait(() => f.queue.snapshot().every(row => row.stage === 'ready'))
    f.queue.restoreOrder(ids); assert.deepEqual(f.queue.snapshot().map(row => row.id), ids)
    assert.equal(f.queue.snapshot().every(row => row.stage === 'ready'), true)
  } finally { f.queue.dispose() }
})
test('deadline: already-aborted and ignored abort both settle without waiting for network', async () => {
  const controller = new AbortController(); controller.abort()
  await assert.rejects(deadline(() => new Promise(() => {}), controller.signal, 1000), { name: 'AbortError' })
  await assert.rejects(deadline(() => new Promise(() => {}), new AbortController().signal, 5), /PHOTO_TIMEOUT/)
})
test('photo queue: revoked access stops queued calls, preserving ready photos and selections', async () => {
  const f = fixture(); let calls = 0
  f.actions.reserve = async () => { calls++; throw Object.assign(new Error('ADMIN_SESSION_REQUIRED'), { status: 401 }) }
  try {
    f.queue.add(files(3)); await wait(() => f.queue.snapshot().every(row => row.stage === 'error'))
    assert.equal(calls, 1); assert.equal(f.queue.snapshot().length, 3); assert.equal(f.uploaded.size, 0)
    assert.equal(f.queue.snapshot().every(row => row.error.includes('Доступ истёк')), true)
  } finally { f.queue.dispose() }
})
test('photo queue: rejected signed capability renews only on explicit retry, preserving ID', async () => {
  const f = fixture(); const upload = f.actions.upload; let invalid = true
  f.actions.upload = async (job, signal, progress) => { if (invalid) throw Error('UPLOAD_CAPABILITY_INVALID'); await upload(job, signal, progress) }
  try {
    f.queue.add(files(1)); await wait(() => f.queue.snapshot()[0].stage === 'error')
    const id = f.queue.snapshot()[0].id; assert.equal(f.queue.snapshot()[0].checkpoint, 'new'); assert.equal(f.calls.filter(c => c.startsWith('reserve:')).length, 1)
    invalid = false; f.queue.retry(id); await wait(() => f.queue.snapshot()[0].stage === 'ready')
    assert.equal(f.reserved.size, 1); assert.equal(f.calls.filter(c => c === `reserve:${id}`).length, 2)
  } finally { f.queue.dispose() }
})
test('photo queue: cancellation at every stage and late completion never produces false ready', async () => {
  for (const leave of [false, true]) for (const name of ['preview', 'reserve', 'upload', 'finalize', 'display'] as const) {
    const f = fixture(1000), original = f.actions[name]; let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    // Preserve real action signatures; the injected transport deliberately ignores abort.
    if (name === 'preview') f.actions.preview = async (...args) => { const value = await (original as PhotoActions['preview'])(...args); await gate; return value }
    if (name === 'reserve') f.actions.reserve = async (...args) => { const value = await (original as PhotoActions['reserve'])(...args); await gate; return value }
    if (name === 'upload') f.actions.upload = async (...args) => { await (original as PhotoActions['upload'])(...args); await gate }
    if (name === 'finalize') f.actions.finalize = async (...args) => { const value = await (original as PhotoActions['finalize'])(...args); await gate; return value }
    if (name === 'display') f.actions.display = async (...args) => { const value = await (original as PhotoActions['display'])(...args); await gate; return value }
    const updates: PhotoJob[][] = []; f.queue.subscribe(rows => updates.push(rows))
    try {
      f.queue.add(files(1)); await wait(() => f.queue.snapshot()[0].stage === name)
      const id = f.queue.snapshot()[0].id
      if (leave) f.queue.dispose(); else f.queue.cancel(id)
      const count = updates.length; release(); await new Promise(resolve => setTimeout(resolve, 5))
      if (leave) { assert.equal(updates.length, count, name); assert.notEqual(f.queue.snapshot()[0].stage, 'ready', name) }
      else assert.equal(f.queue.snapshot()[0].stage, 'cancelled', name)
    } finally { release(); f.queue.dispose() }
  }
})
test('photo queue: queued cancellation skips all server calls until manual retry', async () => {
  const f = fixture()
  try {
    f.queue.add(files(3)); const id = f.queue.snapshot()[1].id; f.queue.cancel(id)
    await wait(() => f.queue.snapshot()[2].stage === 'ready')
    assert.equal(f.calls.some(call => call.endsWith(id)), false); assert.equal(f.queue.snapshot()[0].stage, 'ready')
    f.queue.retry(id); await wait(() => f.queue.snapshot()[1].stage === 'ready'); assert.equal(f.reserved.size, 3)
  } finally { f.queue.dispose() }
})
