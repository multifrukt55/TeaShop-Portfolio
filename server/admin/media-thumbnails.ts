import sharp from 'sharp'

// Server memory only. No Storage writes or public/browser cache. Authorization is checked before every lookup.
const cache = new Map<string, { bytes: Uint8Array; expires: number }>()
const maxBytes = 8 * 1024 * 1024, ttl = 30000
let bytes = 0
export function cachedThumbnail(key: string) {
  const value = cache.get(key)
  if (!value) return undefined
  if (value.expires < Date.now()) { cache.delete(key); bytes -= value.bytes.length; return undefined }
  cache.delete(key); cache.set(key, value)
  return value.bytes
}
export async function makeThumbnail(key: string, source: Uint8Array) {
  const value = new Uint8Array(await sharp(source, { limitInputPixels: 24_000_000 }).resize({ width: 240, height: 240, fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer())
  const prior = cache.get(key); if (prior) { bytes -= prior.bytes.length; cache.delete(key) }
  cache.set(key, { bytes: value, expires: Date.now() + ttl }); bytes += value.length
  while (bytes > maxBytes || cache.size > 64) { const first = cache.keys().next().value!; bytes -= cache.get(first)!.bytes.length; cache.delete(first) }
  return value
}
