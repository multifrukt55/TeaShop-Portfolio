import type { CartItem, Product } from './catalog'
import { addToCart, canBuyVariant, updateCartQuantity } from './cart.ts'

/** Только UI-выбор: несколько доступных вариантов никогда не выбираются автоматически. */
export function catalogVariantId(product: Product, preferredId?: string): string | undefined {
  if (preferredId && product.variants.some((variant) => variant.id === preferredId)) return preferredId
  const available = product.variants.filter((variant) => canBuyVariant(product, variant))
  return available.length === 1 ? available[0].id : product.variants.length === 1 ? product.variants[0].id : undefined
}

// Количество относится только к явно переданной паре product + variant, не ко всему товару.
export function catalogPurchase(product: Product, variantId: string | undefined, cart: readonly CartItem[], products: readonly Product[]) {
  const variant = product.variants.find((item) => item.id === variantId)
  const target = { productId: product.id, variantId: variant?.id ?? '' }
  const line = variant ? cart.find((item) => item.productId === target.productId && item.variantId === target.variantId) : undefined
  const quantity = line?.quantity ?? 0
  const validQuantity = Number.isSafeInteger(quantity) && quantity >= (line ? 1 : 0)
  const canIncrease = !!variant && validQuantity && canBuyVariant(product, variant)
    && addToCart(cart, products, { ...target, quantity: 1 }) !== null
  const canDecrease = !!variant && !!line && validQuantity
    && (quantity === 1 || updateCartQuantity(cart, products, target, -1) !== null)
  return { variant, quantity, canIncrease, canDecrease }
}

export function changeCatalogQuantity(cart: readonly CartItem[], products: readonly Product[], product: Product, variantId: string, delta: -1 | 1): CartItem[] | null {
  const purchase = catalogPurchase(product, variantId, cart, products)
  if (!purchase.variant || (delta !== -1 && delta !== 1)) return null
  const target = { productId: product.id, variantId: purchase.variant.id }
  if (delta === 1) return purchase.canIncrease ? addToCart(cart, products, { ...target, quantity: 1 }) : null
  if (!purchase.canDecrease) return null
  if (purchase.quantity === 1) return cart.filter((item) => item.productId !== target.productId || item.variantId !== target.variantId)
  return updateCartQuantity(cart, products, target, -1)
}
