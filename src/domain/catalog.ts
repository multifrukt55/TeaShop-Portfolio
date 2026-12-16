export interface Category {
  id: string
  name: string
}

export interface ProductVariant {
  id: string
  name: string
  /** Цена в минимальных денежных единицах валюты магазина. */
  priceMinor: number
  available: boolean
}

export interface Product {
  id: string
  name: string
  description: string
  categoryIds: string[]
  variants: ProductVariant[]
  published: boolean
  /** Источники раздельные; display выбирается только после подтверждения публикации. */
  images?: {
    original?: { src: string; alt: string }
    processed?: { src: string; alt: string }
    display: 'original' | 'processed'
  }
}

export interface CartItem {
  productId: string
  variantId: string
  quantity: number
}
