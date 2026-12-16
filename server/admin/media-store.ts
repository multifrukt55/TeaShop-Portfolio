import type { SupabaseClient } from '@supabase/supabase-js'
import { AdminError } from './security.ts'
import { mediaBuckets, mediaMaxBytes, mediaMime, type MediaStore } from './media.ts'

export function supabaseMediaStore(client: SupabaseClient): MediaStore {
  const unavailable = () => new AdminError(503, 'MEDIA_BACKEND_UNAVAILABLE')
  return {
    async assertConfiguration() {
      await Promise.all(Object.values(mediaBuckets).map(async name => {
        const { data, error } = await client.storage.getBucket(name)
        if (error || !data || data.public || !data.file_size_limit || data.file_size_limit > mediaMaxBytes || !data.allowed_mime_types?.length
          || data.allowed_mime_types.some((type: string) => !mediaMime.includes(type as typeof mediaMime[number]))) throw unavailable()
      }))
    },
    async signedUpload(path) {
      const { data, error } = await client.storage.from(mediaBuckets.quarantine).createSignedUploadUrl(path, { upsert: false })
      if (error || !data) throw unavailable()
      return data.signedUrl
    },
    async get(bucket, path) {
      const { data, error } = await client.storage.from(bucket).download(path)
      if (error || !data || data.size > mediaMaxBytes) throw unavailable()
      return new Uint8Array(await data.arrayBuffer())
    },
    async put(bucket, path, bytes, contentType) {
      const { error } = await client.storage.from(bucket).upload(path, bytes, { contentType, upsert: false, cacheControl: '0' })
      if (error) throw unavailable()
    },
  }
}
