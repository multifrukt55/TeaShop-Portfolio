import type { CartItem, Product } from './catalog'
import { inspectCart } from './cart.ts'

export const checkoutLimits = { city: 100, address: 300, comment: 500 } as const
export interface CheckoutDraft {
  method: 'pickup' | 'delivery'
  city: string
  address: string
  comment: string
}
export type CheckoutErrors = Partial<Record<keyof CheckoutDraft, string>>
export function createCheckoutDraft(): CheckoutDraft {
  return { method: 'pickup', city: '', address: '', comment: '' }
}
export function validateCheckout(draft: CheckoutDraft): CheckoutErrors {
  const errors: CheckoutErrors = {}
  if (draft.method !== 'pickup' && draft.method !== 'delivery') errors.method = 'Выберите способ получения.'
  if (draft.method === 'delivery') {
    if (!draft.city.trim()) errors.city = 'Укажите город.'
    else if (draft.city.length > checkoutLimits.city) errors.city = `Не более ${checkoutLimits.city} символов.`
    if (!draft.address.trim()) errors.address = 'Укажите адрес доставки.'
    else if (draft.address.length > checkoutLimits.address) errors.address = `Не более ${checkoutLimits.address} символов.`
  }
  if (draft.comment.length > checkoutLimits.comment) errors.comment = `Не более ${checkoutLimits.comment} символов.`
  return errors
}

/** Только данные для клиентского предпросмотра: без создания заказа/номера и без контактов. */
export function demoCartSummary(cart: readonly CartItem[], products: readonly Product[]) {
  const inspection = inspectCart(cart, products)
  if (!cart.length || inspection.totalMinor === null || inspection.quantity === null) return null
  const lines = inspection.lines.map(({ item, product, variant, totalMinor }) => ({
    productId: item.productId, variantId: item.variantId,
    name: product!.name, variant: variant!.name, quantity: item.quantity,
    priceMinor: variant!.priceMinor, totalMinor: totalMinor!,
  }))
  return { lines, quantity: inspection.quantity, totalMinor: inspection.totalMinor, signature: JSON.stringify(lines) }
}
