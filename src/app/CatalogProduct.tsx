import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import type { CartItem, Product } from '../domain/catalog'
import { catalogPurchase, catalogVariantId } from '../domain/catalog-purchase'
import { canBuyVariant, lineTotal } from '../domain/cart'
import { storeConfig } from '../config/store'
import { ProductImage } from './ProductImage'
import { VariantPicker } from './VariantPicker'
import { Icon } from './ui'

const money = new Intl.NumberFormat(storeConfig.locale, { style: 'currency', currency: storeConfig.currency, currencyDisplay: 'code' })

export function CatalogProduct({ product, products, cart, selectedVariantId, onOpen, onVariant, onQuantity }: {
  product: Product; products: readonly Product[]; cart: readonly CartItem[]; selectedVariantId?: string
  onOpen: () => void; onVariant: (variantId: string) => void; onQuantity: (variantId: string, delta: -1 | 1) => void
}) {
  const variantId = catalogVariantId(product, selectedVariantId)
  const purchase = catalogPurchase(product, variantId, cart, products)
  const variant = purchase.variant
  const primaryAction = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (restoreFocus.current) {
      const button = primaryAction.current
      const target = button?.disabled
        ? button.closest('.tile-buybox')?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), select')
          ?? button.closest('article')?.querySelector<HTMLElement>('.tile-open')
        : button
      target?.focus()
      restoreFocus.current = false
    }
  }, [purchase.quantity])
  function changeQuantity(event: MouseEvent<HTMLButtonElement>, delta: -1 | 1) {
    if (!variant) return
    restoreFocus.current = (purchase.quantity === 0 || (purchase.quantity === 1 && delta === -1))
      && event.currentTarget.matches(':focus-visible')
    onQuantity(variant.id, delta)
  }
  const label = variant ? `${product.name}, ${variant.name}` : product.name
  const price = variant && lineTotal(variant.priceMinor, 1) !== null ? variant.priceMinor : null
  return <article className="catalog-product-tile" data-product-id={product.id}>
    <button className="tile-open" onClick={onOpen} aria-label={`Открыть: ${product.name}`}>
      <ProductImage product={product} />
      <span className="tile-copy"><strong>{product.name}</strong><span className="tile-description">{product.description}</span></span>
    </button>
    <div className="tile-buybox">
      <VariantPicker product={product} selectedId={variantId} name={`catalog-variant-${product.id}`} catalog maxButtons={3} onChange={onVariant}
        canSelect={(item) => canBuyVariant(product, item) || cart.some((line) => line.productId === product.id && line.variantId === item.id && line.quantity > 0)} />
      <div className="tile-price">{price !== null ? <>{money.formatToParts(price / 100).filter((part) => part.type !== 'currency').map((part) => part.value).join('').trim()}<small>{storeConfig.currency}</small></>
        : <span className="tile-price-prompt">{variant ? 'Цена недоступна' : product.variants.some((item) => item.available) ? 'Выберите вес' : 'Нет в наличии'}</span>}</div>
      <div className="tile-action">
        {variant && purchase.quantity > 0 ? <div className="tile-stepper" role="group" aria-label={`Количество: ${label}`}>
          <button aria-label={`Уменьшить: ${label}`} disabled={!purchase.canDecrease} onClick={(event) => changeQuantity(event, -1)}>−</button>
          <output aria-label={`Упаковок: ${label}`} aria-live="polite">{purchase.quantity}</output>
          <button ref={primaryAction} aria-label={`Увеличить: ${label}`} disabled={!purchase.canIncrease} onClick={(event) => changeQuantity(event, 1)}>+</button>
        </div> : <button ref={primaryAction} className="tile-add" disabled={!purchase.canIncrease} onClick={(event) => changeQuantity(event, 1)}
          aria-label={`Добавить в корзину: ${label}`} title={variant ? 'Добавить выбранную фасовку' : 'Сначала выберите фасовку'}><Icon name="cart" /><span>В корзину</span></button>}
      </div>
    </div>
  </article>
}
