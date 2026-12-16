export interface LocalPhoto { id: string; src: string; name: string }
export const photoLimit = 10
export const photoMaxBytes = 10 * 1024 * 1024
export class PhotoValidationError extends Error {}

export function movePhoto<T extends { id: string }>(photos: readonly T[], id: string, to: number): T[] {
  const from = photos.findIndex(photo => photo.id === id)
  if (from < 0 || to < 0 || to >= photos.length || from === to) return [...photos]
  const result = [...photos], [photo] = result.splice(from, 1)
  result.splice(to, 0, photo)
  return result
}

export function checkLocalPhoto(file: Pick<File, 'size' | 'type'>, count: number) {
  if (count >= photoLimit) throw new PhotoValidationError('Можно выбрать до 10 фотографий.')
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new PhotoValidationError('Выберите JPEG, PNG или WebP. HEIC пока не поддерживается.')
  if (file.size <= 0 || file.size > photoMaxBytes) throw new PhotoValidationError('Выберите фотографию размером до 10 МиБ.')
}

/** Только уменьшенное локальное превью. Не загрузка и не серверная валидация. */
export async function photoPreview(file: File, signal?: AbortSignal): Promise<string> {
  const input = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = input
    await image.decode().catch(() => { throw new Error('Не удалось прочитать фото. Выберите другой JPEG, PNG или WebP.') })
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 24_000_000) throw new Error('Для превью выберите изображение до 24 мегапикселей.')
    const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Не удалось подготовить превью.')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Не удалось прочитать фото.')), 'image/webp', 0.85))
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    return URL.createObjectURL(blob)
  } finally { URL.revokeObjectURL(input) }
}
