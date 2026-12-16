import { safePhotoCode, type PhotoDiagnostic } from './admin-photo-diagnostics.ts'
import { deadline } from './admin-request-deadline.ts'
import { uploadDeadline, photoUploadTimeouts, type UploadTimeouts } from './admin-upload-deadline.ts'
import type { ProductPhoto } from '../domain/admin-catalog.ts'
import { checkLocalPhoto, movePhoto } from './admin-product-photos.ts'

export type PhotoStage = 'queued' | 'preview' | 'reserve' | 'upload' | 'finalize' | 'display' | 'ready' | 'error' | 'cancelled'
export interface PhotoJob {
  id: string; src: string; stage: PhotoStage; progress: number; error: string
  attempt?: number; diagnostics?: PhotoDiagnostic[]
  file?: File; uploadUrl?: string; checkpoint: 'new' | 'reserved' | 'uploaded' | 'ready'
}
export interface PhotoActions {
  preview(file: File, signal: AbortSignal): Promise<string>
  reserve(job: PhotoJob, signal: AbortSignal, report?: (status: number) => void): Promise<string>
  upload(job: PhotoJob, signal: AbortSignal, progress: (value: number, loaded?: number) => void, report?: (status: number) => void): Promise<void>
  finalize(job: PhotoJob, signal: AbortSignal, report?: (status: number) => void): Promise<ProductPhoto>
  display(photo: ProductPhoto, signal: AbortSignal, report?: (status: number) => void): Promise<string>
  revoke(url: string): void
}

/** One stable ID/File per selection; retries never create a second reservation. */
export class PhotoQueue {
  private jobs: PhotoJob[]
  private listeners = new Set<(jobs: PhotoJob[]) => void>()
  private running = false
  private disposed = false
  private active: { id: string; controller: AbortController } | null = null
  private urls = new Set<string>()
  private actions: PhotoActions
  private persistent: boolean
  private timeout: number
  private uploadTimeouts: UploadTimeouts
  constructor(actions: PhotoActions, initial: ProductPhoto[] = [], persistent = true, timeout = 45000, uploadTimeouts: UploadTimeouts = photoUploadTimeouts) {
    this.actions = actions; this.persistent = persistent; this.timeout = timeout; this.uploadTimeouts = uploadTimeouts
    this.jobs = initial.map(photo => ({ id: photo.id, src: photo.displayUrl, stage: 'ready', checkpoint: 'ready', progress: 100, error: '' }))
  }
  snapshot() { return this.jobs.map(job => ({ ...job, diagnostics: job.diagnostics?.map(event => ({ ...event })) })) }
  subscribe(listener: (jobs: PhotoJob[]) => void) { this.disposed = false; this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private emit() { if (!this.disposed) for (const listener of this.listeners) listener(this.snapshot()) }
  private patch(id: string, patch: Partial<PhotoJob>) { this.jobs = this.jobs.map(job => job.id === id ? { ...job, ...patch } : job); this.emit() }
  add(files: File[]) {
    // Validate all selected files before accepting any; existing choices are never dropped.
    files.forEach((file, index) => checkLocalPhoto(file, this.jobs.length + index))
    this.jobs = [...this.jobs, ...files.map(file => ({ id: crypto.randomUUID(), src: '', file, stage: 'queued' as const, checkpoint: 'new' as const, progress: 0, error: '' }))]
    this.emit(); void this.pump()
  }
  cancel(id: string) {
    if (this.active?.id === id) this.active.controller.abort()
    this.patch(id, { stage: 'cancelled', error: 'Загрузка отменена. Можно повторить.' })
  }
  retry(id: string) {
    const job = this.jobs.find(job => job.id === id)
    if (!job || !['error', 'cancelled'].includes(job.stage) || !job.file && job.checkpoint !== 'ready') return
    this.patch(id, { stage: 'queued', error: '' }); void this.pump()
  }
  remove(id: string) {
    if (this.active?.id === id) this.active.controller.abort()
    const job = this.jobs.find(job => job.id === id)
    if (job && this.urls.delete(job.src)) this.actions.revoke(job.src)
    this.jobs = this.jobs.filter(job => job.id !== id); this.emit()
  }
  displayFailure(id: string) {
    const job = this.jobs.find(row => row.id === id)
    if (!job || job.stage !== 'ready') return
    this.patch(id, { stage: 'error', error: 'Фото не открылось. Повторите открытие.', diagnostics: [...(job.diagnostics ?? []), { stage: 'display' as const, durationMs: 0, attempt: job.attempt ?? 1, code: 'DISPLAY_FAILED' }].slice(-40) })
  }
  move(id: string, to: number) { this.jobs = movePhoto(this.jobs, id, to); this.emit() }
  restoreOrder(ids: string[]) {
    // Restore order only: do not roll back a photo which completed during a drag.
    this.jobs = [...this.jobs].sort((a, b) => (ids.includes(a.id) ? ids.indexOf(a.id) : ids.length) - (ids.includes(b.id) ? ids.indexOf(b.id) : ids.length)); this.emit()
  }
  dispose() { this.disposed = true; this.active?.controller.abort(); this.listeners.clear(); for (const url of this.urls) this.actions.revoke(url); this.urls.clear() }
  private async pump() {
    if (this.running || this.disposed) return
    this.running = true
    try {
      for (;;) {
        const job = this.jobs.find(job => job.stage === 'queued')
        if (!job || this.disposed) break
        job.attempt = (job.attempt ?? 0) + 1; this.patch(job.id, { attempt: job.attempt })
        const controller = new AbortController(); this.active = { id: job.id, controller }
        const alive = () => !this.disposed && !controller.signal.aborted && this.jobs.some(row => row.id === job.id)
        const record = (name: PhotoStage, started: number, status: number | undefined, error?: unknown) => {
          const current = this.jobs.find(row => row.id === job.id)
          if (current) this.patch(job.id, { diagnostics: [...(current.diagnostics ?? []), { stage: name, attempt: job.attempt!, durationMs: Math.round(performance.now() - started), status, code: error === undefined ? 'OK' : safePhotoCode(error, name) }].slice(-40) })
        }
        const stage = async <T>(name: PhotoStage, work: (signal: AbortSignal, report: (status: number) => void) => Promise<T>, upload = false) => {
          if (!alive()) throw new DOMException('Cancelled', 'AbortError')
          this.patch(job.id, { stage: name })
          const started = performance.now(); let status: number | undefined
          const report = (value: number) => { if (value >= 100 && value <= 599) status = value }
          try {
            const value = upload ? await work(controller.signal, report) : await deadline(signal => work(signal, report), controller.signal, name === 'preview' ? Math.min(this.timeout, 15000) : this.timeout)
            record(name, started, status); return value
          } catch (error) {
            if (error && typeof error === 'object' && 'status' in error) report(Number(error.status))
            record(name, started, status, error); throw error
          }
        }
        try {
          if (!job.src) {
            const src = await stage('preview', signal => this.actions.preview(job.file!, signal))
            if (!alive()) { this.actions.revoke(src); continue }
            this.urls.add(src); job.src = src; this.patch(job.id, { src })
          }
          if (this.persistent) {
            if (job.checkpoint === 'new') {
              job.uploadUrl = await stage('reserve', (signal, report) => this.actions.reserve(job, signal, report))
              job.checkpoint = 'reserved'; this.patch(job.id, { uploadUrl: job.uploadUrl, checkpoint: job.checkpoint })
            }
            if (job.checkpoint === 'reserved') {
              // No enclosing 45s deadline: progress may legitimately continue for minutes.
              this.patch(job.id, { stage: 'upload', progress: 0 })
              await stage('upload', (outerSignal, report) => uploadDeadline((signal, heartbeat) => this.actions.upload(job, signal, (progress, loaded) => {
                if (alive()) { heartbeat(loaded ?? progress); this.patch(job.id, { progress }) }
              }, report), outerSignal, this.uploadTimeouts), true)
              job.checkpoint = 'uploaded'; this.patch(job.id, { checkpoint: job.checkpoint })
            }
            // If the prior response was lost, finalize returns the same ready asset.
            const photo = await stage('finalize', (signal, report) => this.actions.finalize(job, signal, report))
            const src = await stage('display', (signal, report) => this.actions.display(photo, signal, report))
            if (!alive()) { this.actions.revoke(src); continue }
            this.urls.add(src); if (this.urls.delete(job.src)) this.actions.revoke(job.src)
            job.src = src
          }
          if (alive()) this.patch(job.id, { stage: 'ready', checkpoint: 'ready', src: job.src, progress: 100, error: '', file: undefined, uploadUrl: undefined })
        } catch (error) {
          if (!this.disposed && this.jobs.some(row => row.id === job.id)) {
            if (controller.signal.aborted && this.jobs.find(row => row.id === job.id)?.stage === 'queued') continue
            const cancelled = controller.signal.aborted
            const code = error instanceof Error ? error.message : ''
            controller.abort()
            if (code === 'UPLOAD_CAPABILITY_INVALID') {
              // A manual retry obtains a new capability for the SAME reservation.
              // The server still enforces its 15-minute reservation lifetime.
              this.patch(job.id, { stage: 'error', checkpoint: 'new', uploadUrl: undefined, progress: 0, error: 'Не удалось начать передачу. Нажмите повтор, чтобы обновить доступ к загрузке.' })
              continue
            }
            const accessDenied = typeof error === 'object' && error !== null && 'status' in error && [401, 403].includes(Number(error.status))
            if (accessDenied) {
              this.jobs = this.jobs.map(row => row.stage === 'queued' ? { ...row, stage: 'error', error: 'Доступ истёк. Текст и готовые фото остаются в редакторе.' } : row)
              this.patch(job.id, { stage: 'error', error: 'Доступ истёк. Текст и готовые фото остаются в редакторе.' })
              continue
            }
            const message = cancelled ? 'Загрузка отменена. Можно повторить.' : code === 'PHOTO_UPLOAD_IDLE' ? 'Нет прогресса передачи. Повторите или отмените фото.' : code === 'PHOTO_UPLOAD_LIMIT' ? 'Превышен предельный срок передачи. Повторите или отмените фото.' : code === 'PHOTO_TIMEOUT' ? 'Этап не ответил вовремя. Повторите или отмените фото.' : code === 'MEDIA_BUSY' ? 'Сервер ещё обрабатывает фото. Повторите немного позже.' : code === 'MEDIA_EXPIRED' ? 'Резерв истёк. Уберите фото и выберите его заново.' : code === 'MEDIA_INVALID' ? 'Файл не прошёл проверку JPEG/PNG/WebP.' : code === 'UPLOAD_NETWORK' || error instanceof TypeError ? 'Сеть прервала загрузку. Проверьте соединение и повторите.' : this.jobs.find(row => row.id === job.id)?.stage === 'display' ? 'Фото загружено, но не открылось. Повторите открытие.' : 'Не удалось добавить фото. Введённый текст остаётся в редакторе. Повторите.'
            this.patch(job.id, { stage: cancelled ? 'cancelled' : 'error', error: message })
          }
        } finally { this.active = null }
      }
    } finally { this.running = false }
  }
}
