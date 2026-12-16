/** Deadline also settles if a WebView/transport ignores abort. No automatic retries. */
export function deadline<T>(work: (signal: AbortSignal) => Promise<T>, parent: AbortSignal, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController()
    let settled = false
    const finish = (error?: unknown, value?: T) => {
      if (settled) return
      settled = true; clearTimeout(timer); parent.removeEventListener('abort', cancel)
      if (error) reject(error); else resolve(value as T)
    }
    const cancel = () => { controller.abort(); finish(new DOMException('Cancelled', 'AbortError')) }
    const timer = setTimeout(() => { controller.abort(); finish(new Error('PHOTO_TIMEOUT')) }, ms)
    if (parent.aborted) { cancel(); return }
    parent.addEventListener('abort', cancel, { once: true })
    Promise.resolve().then(() => work(controller.signal)).then(value => finish(undefined, value), error => finish(error))
  })
}

