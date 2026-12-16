import { useState } from 'react'
import type { Product } from '../domain/catalog'
import { Icon } from './ui'

export function ProductImage({ product, thumbnail = false }: { product?: Product; thumbnail?: boolean }) {
  const image = product?.images?.[product.images.display]
  const [failed, setFailed] = useState<string>()
  return <div className={`product-image${thumbnail ? ' product-thumbnail' : ''}`}>
    {image && failed !== image.src
      ? <img src={image.src} alt={image.alt} loading="lazy" decoding="async" onError={() => setFailed(image.src)} />
      : thumbnail ? <div className="product-thumbnail-placeholder" role="img" aria-label="Изображение товара отсутствует"><Icon name="cup" /></div>
        : <div className="product-art-placeholder" role="img" aria-label="Временная заглушка изображения товара"><span className="placeholder-mountains" aria-hidden="true" /><Icon name="cup" /><span>Временная заглушка</span></div>}
  </div>
}
