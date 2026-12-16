import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { MediaStore } from '../../server/admin/media.ts'

/** Local disk implementation for tests only, never imported into app/runtime. */
export class LocalMediaStore implements MediaStore {
  tokens = new Map<string, string>()
  available = true
  readonly root: string
  readonly uploadOrigin: string
  constructor(root: string, uploadOrigin = 'https://teashop-products.example') { this.root = root; this.uploadOrigin = uploadOrigin }
  async assertConfiguration() { if (!this.available) throw new Error('LOCAL_STORAGE_UNAVAILABLE') }
  file(bucket: string, key: string) {
    if (!/^[a-z-]+$/.test(bucket) || !/^[0-9a-f-]+(?:\/(?:display|original))?$/.test(key)) throw new Error('LOCAL_PATH_DENIED')
    return join(this.root, bucket, key)
  }
  async signedUpload(key: string) { const token = randomUUID(); this.tokens.set(key, token); return `${this.uploadOrigin}/__test/storage/${key}?token=${token}` }
  async get(bucket: string, key: string) { return new Uint8Array(await readFile(this.file(bucket, key))) }
  async put(bucket: string, key: string, bytes: Uint8Array) {
    const path = this.file(bucket, key)
    await mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true, mode: 0o700 })
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
  }
}
