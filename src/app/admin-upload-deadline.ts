export interface UploadTimeouts { idleMs: number; totalMs: number }
/** 10 MiB at ~18 KiB/s fits 10 minutes; reserve expires after 15 minutes.
 * Keep 45 seconds of tolerance for mobile stalls, without resetting the hard cap.
 */
export const photoUploadTimeouts: Readonly<UploadTimeouts> = { idleMs: 45_000, totalMs: 600_000 }

/** Tracks increasing BYTE counts, not rounded percentages or repeated heartbeat events.
 * Settles even if the transport ignores abort. Used independently by queue and XHR.
 */
export function uploadDeadline<T>(work: (signal: AbortSignal, progress: (loaded: number) => void) => Promise<T>, parent: AbortSignal, limits: UploadTimeouts = photoUploadTimeouts): Promise<T> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController()
    let settled = false, loaded = 0
    const finish = (error?: unknown, value?: T) => {
      if (settled) return
      settled = true; clearTimeout(idle); clearTimeout(total); parent.removeEventListener('abort', cancel)
      if (error) { reject(error); controller.abort() } else resolve(value as T)
    }
    const cancel = () => finish(new DOMException('Cancelled', 'AbortError'))
    let idle = setTimeout(() => finish(new Error('PHOTO_UPLOAD_IDLE')), limits.idleMs)
    const total = setTimeout(() => finish(new Error('PHOTO_UPLOAD_LIMIT')), limits.totalMs)
    const progress = (next: number) => {
      if (settled || !Number.isFinite(next) || next <= loaded) return
      loaded = next; clearTimeout(idle); idle = setTimeout(() => finish(new Error('PHOTO_UPLOAD_IDLE')), limits.idleMs)
    }
    if (parent.aborted) { cancel(); return }
    parent.addEventListener('abort', cancel, { once: true })
    Promise.resolve().then(() => work(controller.signal, progress)).then(value => finish(undefined, value), error => finish(error))
  })
}
