import type { Product } from './catalog'

/** Выбор из опубликованных товаров с доступным вариантом, без повтора при наличии альтернатив. */
export function pickRandomProduct(products: readonly Product[], previousId?: string): Product | undefined {
  const available = products.filter((product) => product.published && product.variants.some((variant) => variant.available))
  const candidates = available.length > 1
    ? available.filter((product) => product.id !== previousId)
    : available
  return candidates.length ? candidates[Math.floor(Math.random() * candidates.length)] : undefined
}
