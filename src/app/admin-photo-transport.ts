import { AccessFailure, request } from './admin-api.ts'
import { photoPreview } from './admin-product-photos.ts'
import type { PhotoActions, PhotoJob } from './admin-photo-queue.ts'
import type { ProductPhoto } from '../domain/admin-catalog.ts'
import { uploadDeadline, photoUploadTimeouts, type UploadTimeouts } from './admin-upload-deadline.ts'

/** Interpret only safe protocol codes; never expose Storage response bodies/URLs. */
export function uploadResponseError(status: number, responseText: string): Error | undefined {
  let body: { error?: string; code?: string } = {}
  try { body = JSON.parse(responseText) ?? {} } catch { /* Non-JSON failure. */ }
  const duplicate = status === 409 || status === 400 && (['Duplicate', 'ResourceAlreadyExists', 'KeyAlreadyExists'].includes(body.error ?? '') || ['ResourceAlreadyExists', 'KeyAlreadyExists'].includes(body.code ?? ''))
  const capabilityInvalid = [400, 401, 403].includes(status) && (['InvalidJWT', 'ExpiredToken', 'TokenExpired', 'InvalidSignature'].includes(body.error ?? '') || ['InvalidJWT', 'ExpiredToken', 'TokenExpired', 'InvalidSignature'].includes(body.code ?? ''))
  return status >= 200 && status < 300 || duplicate ? undefined : new AccessFailure(status, capabilityInvalid ? 'UPLOAD_CAPABILITY_INVALID' : 'UPLOAD_FAILED')
}
export function uploadPhoto(job: PhotoJob, signal: AbortSignal, progress: (value: number, loaded?: number) => void, limits: UploadTimeouts = photoUploadTimeouts, report?: (status: number) => void): Promise<void> {
  return uploadDeadline((boundedSignal, heartbeat) => new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const cancel = () => { xhr.abort(); finish(new DOMException('Cancelled', 'AbortError')) }
    const finish = (error?: Error) => { boundedSignal.removeEventListener('abort', cancel); if (error) reject(error); else resolve() }
    xhr.upload.onprogress = event => { heartbeat(event.loaded); progress(event.lengthComputable ? Math.round(event.loaded / event.total * 100) : 0, event.loaded) }
    xhr.onload = () => { report?.(xhr.status); finish(uploadResponseError(xhr.status, xhr.responseText)) }
    xhr.onerror = () => finish(new Error('UPLOAD_NETWORK'))
    xhr.ontimeout = () => finish(new Error('PHOTO_UPLOAD_LIMIT'))
    xhr.onabort = () => finish(new DOMException('Cancelled', 'AbortError'))
    xhr.open('PUT', job.uploadUrl!, true); xhr.timeout = limits.totalMs; xhr.withCredentials = false
    xhr.setRequestHeader('content-type', job.file!.type); xhr.setRequestHeader('x-upsert', 'false'); xhr.setRequestHeader('cache-control', 'max-age=0')
    if (boundedSignal.aborted) { cancel(); return }
    boundedSignal.addEventListener('abort', cancel, { once: true }); xhr.send(job.file!)
  }), signal, limits)
}

export function photoActions(productId: string, csrf: string): PhotoActions {
  return {
    preview: photoPreview,
    async reserve(job, signal, report) { const value = await request<{ uploadUrl: string }>('images/reserve', { id: job.id, productId, mime: job.file!.type, size: job.file!.size }, csrf, signal, 45000, report); return value.uploadUrl },
    upload: (job, signal, progress, report) => uploadPhoto(job, signal, progress, photoUploadTimeouts, report),
    finalize: (job, signal, report) => request<ProductPhoto>('images/finalize', { id: job.id, productId }, csrf, signal, 45000, report),
    async display(photo, signal, report) {
      const response = await fetch(photo.displayUrl, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal })
      report?.(response.status)
      if (!response.ok) throw new AccessFailure(response.status, 'MEDIA_DISPLAY_FAILED')
      const blob = await response.blob()
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
      if (blob.type !== 'image/webp' || !blob.size || blob.size > 2 * 1024 * 1024) throw new Error('MEDIA_DISPLAY_FAILED')
      const url = URL.createObjectURL(blob)
      try {
        await new Promise<void>((resolve, reject) => {
          const image = new Image()
          const finish = (error?: Error) => { signal.removeEventListener('abort', cancel); image.onload = null; image.onerror = null; if (error) { image.src = ''; reject(error) } else resolve() }
          const cancel = () => finish(new DOMException('Cancelled', 'AbortError'))
          image.onload = () => finish(); image.onerror = () => finish(new Error('MEDIA_DISPLAY_FAILED'))
          if (signal.aborted) { cancel(); return }
          signal.addEventListener('abort', cancel, { once: true }); image.src = url
        })
        return url
      } catch (error) { URL.revokeObjectURL(url); throw error }
    },
    revoke: URL.revokeObjectURL.bind(URL),
  }
}
