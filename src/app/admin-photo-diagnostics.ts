import type { PhotoJob, PhotoStage } from './admin-photo-queue.ts'

export interface PhotoDiagnostic { stage: PhotoStage; attempt: number; durationMs: number; status?: number; code: string }
const codes = new Set(['OK', 'CANCELLED', 'NETWORK', 'ACCESS_DENIED', 'RESERVATION_EXPIRED', 'SERVER_PROCESSING', 'DISPLAY_FAILED', 'CAPABILITY_INVALID', 'TIMEOUT', 'UPLOAD_IDLE', 'UPLOAD_LIMIT', 'INVALID_IMAGE', 'SERVER_FAILED', 'UNKNOWN'])
export function safePhotoCode(error: unknown, stage: PhotoStage): string {
  const value = error instanceof Error ? error.message : ''
  const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : undefined
  if (value === 'UPLOAD_CAPABILITY_INVALID') return 'CAPABILITY_INVALID'
  if ([401, 403].includes(status ?? 0)) return 'ACCESS_DENIED'
  if (value === 'MEDIA_EXPIRED') return 'RESERVATION_EXPIRED'
  if (value === 'MEDIA_BUSY') return 'SERVER_PROCESSING'
  if (value === 'PHOTO_UPLOAD_IDLE') return 'UPLOAD_IDLE'
  if (value === 'PHOTO_UPLOAD_LIMIT') return 'UPLOAD_LIMIT'
  if (value === 'PHOTO_TIMEOUT') return 'TIMEOUT'
  if (error instanceof Error && error.name === 'AbortError') return 'CANCELLED'
  if (value === 'UPLOAD_NETWORK' || error instanceof TypeError) return 'NETWORK'
  if (stage === 'display') return 'DISPLAY_FAILED'
  if (value === 'MEDIA_INVALID') return 'INVALID_IMAGE'
  if (status && status >= 500) return 'SERVER_FAILED'
  return 'UNKNOWN'
}
/** Deliberately reconstruct the report. Never serialize jobs, Errors, URLs or server bodies. */
export function photoReport(jobs: readonly PhotoJob[]): string {
  return ['TeaShop photo report v1', ...jobs.flatMap((job, index) => (job.diagnostics ?? []).map(event =>
    `photo=${index + 1} stage=${['queued','preview','reserve','upload','finalize','display','ready','error','cancelled'].includes(event.stage) ? event.stage : 'error'} attempt=${Math.max(1, Math.trunc(event.attempt) || 1)} duration_ms=${Math.max(0, Math.trunc(event.durationMs) || 0)} http=${Number.isInteger(event.status) && event.status! >= 100 && event.status! <= 599 ? event.status : '-'} code=${codes.has(event.code) ? event.code : 'UNKNOWN'}`))].join('\n')
}
