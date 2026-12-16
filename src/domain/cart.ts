import type { CartItem, Product, ProductVariant } from './catalog'

export function lineTotal(priceMinor: number, quantity: number): number | null {
  if (!Number.isSafeInteger(priceMinor) || priceMinor < 0 || !Number.isSafeInteger(quantity) || quantity < 1) return null
  const total = priceMinor * quantity
  return Number.isSafeInteger(total) ? total : null
}

export function canBuyVariant(product: Product, variant: ProductVariant): boolean {
  return product.published && variant.available && lineTotal(variant.priceMinor, 1) !== null
}

export function initialSelection(product: Product) {
  return { variantId: product.variants.find((variant) => canBuyVariant(product, variant))?.id ?? null, quantity: 1 }
}

export function changeQuantity(quantity: number, delta: -1 | 1, priceMinor: number): number {
  if (!Number.isSafeInteger(quantity) || quantity < 1) return 1
  const next = Math.max(1, quantity + delta)
  return lineTotal(priceMinor, next) !== null ? next : quantity
}

export interface CartLine {
  item: CartItem
  product: Product | undefined
  variant: ProductVariant | undefined
  problem: string | null
  totalMinor: number | null
}

/** Недоступные позиции остаются видимыми, но не входят в доступную сумму. */
export function inspectCart(items: readonly CartItem[], products: readonly Product[]) {
  const lines: CartLine[] = items.map((item) => {
    const product = products.find((entry) => entry.id === item.productId)
    const variant = product?.variants.find((entry) => entry.id === item.variantId)
    const amount = variant ? lineTotal(variant.priceMinor, item.quantity) : null
    const problem = !product ? 'Товар больше не найден в каталоге.'
      : !product.published ? 'Товар снят с публикации.'
      : !variant ? 'Выбранный вариант больше не найден в каталоге.'
      : !variant.available ? 'Выбранный вариант больше не доступен.'
      : amount === null ? 'Некорректное количество или цена позиции.' : null
    return { item, product, variant, problem, totalMinor: problem ? null : amount }
  })
  let quantity: number | null = 0
  let availableTotalMinor: number | null = 0
  for (const line of lines) {
    if (!Number.isSafeInteger(line.item.quantity) || line.item.quantity < 1 || quantity === null
      || !Number.isSafeInteger(quantity + line.item.quantity)) quantity = null
    else quantity += line.item.quantity
    if (line.totalMinor !== null && availableTotalMinor !== null) {
      const next: number = availableTotalMinor + line.totalMinor
      availableTotalMinor = Number.isSafeInteger(next) ? next : null
    }
  }
  const totalMinor = lines.some((line) => line.problem) || quantity === null ? null : availableTotalMinor
  return { lines, quantity, totalMinor, availableTotalMinor }
}

export function cartTotals(items: readonly CartItem[], products: readonly Product[]): { quantity: number; totalMinor: number } | null {
  const { quantity, totalMinor } = inspectCart(items, products)
  return quantity !== null && totalMinor !== null ? { quantity, totalMinor } : null
}

export function updateCartQuantity(items: readonly CartItem[], products: readonly Product[], target: Pick<CartItem, 'productId' | 'variantId'>, delta: -1 | 1): CartItem[] | null {
  if (delta !== 1 && delta !== -1) return null
  const index = items.findIndex((item) => item.productId === target.productId && item.variantId === target.variantId)
  if (index < 0) return null
  const current = inspectCart([items[index]], products).lines[0]
  if (!current.variant || lineTotal(current.variant.priceMinor, current.item.quantity) === null || (delta === 1 && current.problem)) return null
  const quantity = Math.max(1, current.item.quantity + delta)
  if (lineTotal(current.variant.priceMinor, quantity) === null) return null
  const next = items.map((item, i) => i === index ? { ...item, quantity } : item)
  const inspection = inspectCart(next, products)
  return inspection.quantity !== null && inspection.availableTotalMinor !== null ? next : null
}

/** Проверка повторяется при добавлении, а не только через disabled в интерфейсе. */
export function addToCart(items: readonly CartItem[], products: readonly Product[], item: CartItem): CartItem[] | null {
  if (cartTotals([item], products) === null) return null
  const index = items.findIndex((entry) => entry.productId === item.productId && entry.variantId === item.variantId)
  const next = index < 0 ? [...items, { ...item }] : items.map((entry, i) => i === index ? { ...entry, quantity: entry.quantity + item.quantity } : entry)
  return cartTotals(next, products) !== null ? next : null
}
