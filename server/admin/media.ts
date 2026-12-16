import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { cachedThumbnail, makeThumbnail } from './media-thumbnails.ts'
import { AdminError, readBody } from './security.ts'
import { uuidPattern } from '../../src/domain/admin-catalog.ts'

export const mediaBuckets = { quarantine: 'teashop-quarantine', permanent: 'teashop-media' } as const
export const mediaMaxBytes = 10 * 1024 * 1024
export const mediaMime = ['image/jpeg', 'image/png', 'image/webp'] as const
export interface MediaAsset { id: string; product_id: string; mime: string; size_bytes: number; state: 'pending' | 'processing' | 'ready' | 'attached'; original_sha: string | null; display_sha: string | null }
export interface MediaStore {
  assertConfiguration(): Promise<void>
  signedUpload(path: string): Promise<string>
  get(bucket: string, path: string): Promise<Uint8Array>
  put(bucket: string, path: string, bytes: Uint8Array, mime: string): Promise<void>
}
export interface MediaRepository {
  operation(hash: string, operation: string, payload: Record<string, unknown>): Promise<MediaAsset>
  store: MediaStore
}
export const mediaSha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
export function photoView(id: string) { return { id, displayUrl: `/api/admin/images/${id}/display` } }
export async function sanitizeImage(bytes: Uint8Array, mime: string) {
  if (!bytes.length || bytes.length > mediaMaxBytes) throw new AdminError(400, 'MEDIA_INVALID')
  try {
    const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning', animated: true })
    const metadata = await image.metadata()
    if (`image/${metadata.format === 'jpeg' ? 'jpeg' : metadata.format}` !== mime || !mediaMime.includes(mime as typeof mediaMime[number]) || (metadata.pages ?? 1) > 1) throw new Error('format')
    const { data, info } = await image.rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer({ resolveWithObject: true })
    if (!data.length || data.length > 2 * 1024 * 1024) throw new Error('size')
    // sharp strips EXIF/GPS by default; never call withMetadata/keepMetadata.
    return { bytes: data, width: info.width, height: info.height }
  } catch { throw new AdminError(400, 'MEDIA_INVALID') }
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new AdminError(400, 'MEDIA_INVALID')
  return value.toLowerCase()
}
async function ensureObject(store: MediaStore, path: string, bytes: Uint8Array, mime: string) {
  try { await store.put(mediaBuckets.permanent, path, bytes, mime) }
  catch {
    // Only accept an already-written immutable object if its bytes match exactly.
    const existing = await store.get(mediaBuckets.permanent, path)
    if (mediaSha(existing) !== mediaSha(bytes)) throw new AdminError(409, 'MEDIA_CONTENT_CONFLICT')
  }
}

export async function mediaRequest(request: Request, path: string, hash: string, repository: MediaRepository): Promise<Response | object | undefined> {
  const display = path.match(/^images\/([0-9a-f-]+)\/display$/i)
  if (request.method === 'GET' && display) {
    const size = new URL(request.url).searchParams.get('size')
    if (size !== null && size !== 'thumb') throw new AdminError(400, 'MEDIA_INVALID')
    const [asset] = await Promise.all([repository.operation(hash, 'display', { id: id(display[1]) }), repository.store.assertConfiguration()])
    if (!asset.display_sha) throw new AdminError(503, 'MEDIA_BACKEND_UNAVAILABLE')
    const key = asset.id + ':' + asset.display_sha
    let bytes = size === 'thumb' ? cachedThumbnail(key) : undefined
    if (!bytes) {
      bytes = await repository.store.get(mediaBuckets.permanent, `${asset.id}/display`)
      if (mediaSha(bytes) !== asset.display_sha || bytes.length > 2 * 1024 * 1024) throw new AdminError(503, 'MEDIA_BACKEND_UNAVAILABLE')
      if (size === 'thumb') bytes = await makeThumbnail(key, bytes)
    }
    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store', 'Vercel-CDN-Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; sandbox" } })
  }
  if (request.method !== 'POST' || !['images/reserve', 'images/finalize'].includes(path)) return undefined
  const body = await readBody(request), productId = id(body.productId), assetId = id(body.id)
  await repository.store.assertConfiguration()
  if (path === 'images/reserve') {
    if (!mediaMime.includes(body.mime as typeof mediaMime[number]) || !Number.isSafeInteger(body.size) || Number(body.size) < 1 || Number(body.size) > mediaMaxBytes) throw new AdminError(400, 'MEDIA_INVALID')
    const asset = await repository.operation(hash, 'reserve', { id: assetId, productId, mime: body.mime, size: body.size })
    return { id: asset.id, uploadUrl: await repository.store.signedUpload(asset.id) }
  }
  const leaseId = randomUUID()
  const asset = await repository.operation(hash, 'claim', { id: assetId, productId, leaseId })
  if (asset.state === 'ready' || asset.state === 'attached') return photoView(asset.id)
  try {
    const original = await repository.store.get(mediaBuckets.quarantine, asset.id)
    if (original.length !== Number(asset.size_bytes)) throw new AdminError(400, 'MEDIA_INVALID')
    const safe = await sanitizeImage(original, asset.mime)
    await ensureObject(repository.store, `${asset.id}/original`, original, asset.mime)
    await ensureObject(repository.store, `${asset.id}/display`, safe.bytes, 'image/webp')
    await repository.operation(hash, 'complete', { id: asset.id, productId, leaseId, originalSha: mediaSha(original), displaySha: mediaSha(safe.bytes), displaySize: safe.bytes.length, width: safe.width, height: safe.height })
    return photoView(asset.id)
  } catch (error) {
    await repository.operation(hash, 'fail', { id: asset.id, leaseId }).catch(() => {})
    if (error instanceof AdminError) throw error
    throw new AdminError(503, 'MEDIA_BACKEND_UNAVAILABLE')
  }
}
