import test from 'node:test'
import assert from 'node:assert/strict'
import { PhotoQueue, type PhotoActions, type PhotoJob } from '../src/app/admin-photo-queue.ts'
import { photoReport, safePhotoCode } from '../src/app/admin-photo-diagnostics.ts'
import { AccessFailure } from '../src/app/admin-api.ts'

async function settle(queue: PhotoQueue, stage: string) {
  for (let i = 0; i < 200; i++) { if (queue.snapshot()[0]?.stage === stage) return; await new Promise(resolve => setTimeout(resolve, 2)) }
  assert.fail('Queue did not settle')
}
const file = () => new File(['synthetic'], 'private-user-file-name.jpg', { type: 'image/jpeg' })
function actions(): PhotoActions {
  return { preview: async () => 'blob:private-photo', reserve: async (_job, _signal, report) => { report?.(201); return 'https://private.invalid/?token=secret' }, upload: async (_job, _signal, progress, report) => { progress(100); report?.(200) }, finalize: async (job, _signal, report) => { report?.(200); return { id: job.id, displayUrl: '/private' } }, display: async (_photo, _signal, report) => { report?.(200); return 'blob:confirmed' }, revoke() {} }
}
test('safe diagnostics: stage, attempt, actual HTTP status and timing survive recovery; no raw data', async () => {
  for (const stage of ['reserve', 'upload', 'finalize', 'display'] as const) {
    const a = actions(), original = a[stage]; let fail = true
    const failure = new AccessFailure(503, 'raw response: token=secret cookies initData CSRF private-user-file-name')
    // Throw after the successful operation to reproduce a lost response.
    if (stage === 'reserve') { const run = original as PhotoActions['reserve']; a.reserve = async (...args) => { const result = await run(...args); if (fail) { fail = false; throw failure } return result } }
    if (stage === 'upload') { const run = original as PhotoActions['upload']; a.upload = async (...args) => { await run(...args); if (fail) { fail = false; throw failure } } }
    if (stage === 'finalize') { const run = original as PhotoActions['finalize']; a.finalize = async (...args) => { const result = await run(...args); if (fail) { fail = false; throw failure } return result } }
    if (stage === 'display') { const run = original as PhotoActions['display']; a.display = async (...args) => { const result = await run(...args); if (fail) { fail = false; throw failure } return result } }
    const queue = new PhotoQueue(a)
    try {
      queue.add([file()]); await settle(queue, 'error'); const id = queue.snapshot()[0].id
      const report = photoReport(queue.snapshot()); assert.match(report, new RegExp(`stage=${stage} attempt=1 duration_ms=\\d+ http=503`)); assert.doesNotMatch(report, /private|secret|token|cookies|initData|CSRF|raw response|blob:|https:/)
      queue.retry(id); await settle(queue, 'ready'); assert.equal(queue.snapshot()[0].id, id)
      assert.match(photoReport(queue.snapshot()), /attempt=2 .*http=200 code=OK/)
      const copy = queue.snapshot(); copy[0].diagnostics![0].code = 'MUTATED'; assert.doesNotMatch(photoReport(queue.snapshot()), /MUTATED/)
    } finally { queue.dispose() }
  }
})
test('safe diagnostics separate network, permission, reservation, processing and rendering failures', () => {
  for (const [error, stage, code] of [
    [new TypeError('Failed to fetch'), 'reserve', 'NETWORK'], [new AccessFailure(403, 'raw secret'), 'upload', 'ACCESS_DENIED'],
    [new AccessFailure(409, 'MEDIA_EXPIRED'), 'reserve', 'RESERVATION_EXPIRED'], [new AccessFailure(409, 'MEDIA_BUSY'), 'finalize', 'SERVER_PROCESSING'],
    [new Error('MEDIA_DISPLAY_FAILED'), 'display', 'DISPLAY_FAILED'], [new AccessFailure(400, 'UPLOAD_CAPABILITY_INVALID'), 'upload', 'CAPABILITY_INVALID'],
  ] as const) assert.equal(safePhotoCode(error, stage), code)
  const job = { diagnostics: [{ stage: 'https://secret', attempt: 1, durationMs: 1, status: 700, code: 'cookie=secret' }] } as unknown as PhotoJob
  assert.doesNotMatch(photoReport([job]), /secret|700/)
})
test('existing saved photo can recover display without File, new reserve or PUT', async () => {
  const a = actions(); let finalize = 0
  a.reserve = async () => { assert.fail('must not reserve saved photo') }; a.upload = async () => { assert.fail('must not re-upload saved photo') }
  a.finalize = async job => { finalize++; return { id: job.id, displayUrl: '/display' } }
  const queue = new PhotoQueue(a, [{ id: 'saved-id', displayUrl: '/saved' }])
  try {
    queue.displayFailure('saved-id'); assert.equal(queue.snapshot()[0].stage, 'error'); queue.retry('saved-id'); await settle(queue, 'ready')
    assert.equal(finalize, 1); assert.equal(queue.snapshot()[0].id, 'saved-id'); assert.match(photoReport(queue.snapshot()), /DISPLAY_FAILED/)
  } finally { queue.dispose() }
})
