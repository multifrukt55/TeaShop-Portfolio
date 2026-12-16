/** Synthetic high-entropy images; never user files or cloud objects. */
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
export async function largePhotos() {
  const width = 1860, raw = randomBytes(width * width * 3), input = { raw: { width, height: width, channels: 3 as const } }
  const photos = [
    { name: 'large-local.jpg', mime: 'image/jpeg', bytes: await sharp(raw, input).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer() },
    { name: 'large-local.png', mime: 'image/png', bytes: await sharp(raw, input).png().toBuffer() },
    { name: 'large-local.webp', mime: 'image/webp', bytes: await sharp(raw, input).webp({ lossless: true }).toBuffer() },
  ]
  for (const photo of photos) if (photo.bytes.length < 0.95 * 10485760 || photo.bytes.length > 10485760) throw Error('LOCAL_LARGE_FIXTURE_OUTSIDE_LIMIT')
  return photos
}
