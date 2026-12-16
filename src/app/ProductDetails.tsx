import type { Dispatch } from 'react'
import { storeConfig } from '../config/store'
import { mockCatalog } from '../data/catalog'
import type { Product } from '../domain/catalog'
import { canBuyVariant, lineTotal } from '../domain/cart'
import type { ShopAction, ShopState } from './shop-state'
import { ProductImage } from './ProductImage'
import { VariantPicker } from './VariantPicker'
import { Icon } from './ui'

const categories = mockCatalog.getCategories()
const money = new Intl.NumberFormat(storeConfig.locale, { style: 'currency', currency: storeConfig.currency })

export function ProductDetails({ product, selection, notice, dispatch, onBack, backLabel }: {
  product: Product; selection: ShopState['selection']; notice: string; dispatch: Dispatch<ShopAction>
  onBack: () => void; backLabel: string
}) {
  const variant = product.variants.find((item) => item.id === selection?.variantId)
  const quantity = selection?.quantity ?? 1
  const total = variant ? lineTotal(variant.priceMinor, quantity) : null
  const canAdd = variant && canBuyVariant(product, variant) && total !== null
  return <section className="card product-details">
    <button className="button-quiet back-button" onClick={onBack}><Icon name="arrow-left" />{backLabel}</button>
    <div className="product-layout">
      <ProductImage product={product} />
      <div className="product-info">
        <h2>{product.name}</h2>
        <p className="product-description">{product.description}</p>
        <VariantPicker product={product} selectedId={variant?.id} name="product-variant" maxButtons={4}
          canSelect={(item) => canBuyVariant(product, item)} onChange={(id) => dispatch({ type: 'select-variant', id })} />
        <div className="product-purchase">
          <div className="product-unit-price"><span className="helper">{variant ? `За ${variant.name}` : 'За выбранную фасовку'}</span><strong>{variant && lineTotal(variant.priceMinor, 1) !== null ? money.format(variant.priceMinor / 100) : 'Выберите фасовку'}</strong></div>
          <div className="quantity-control" role="group" aria-label="Количество товара">
            <button aria-label="Уменьшить количество" disabled={!variant || quantity <= 1} onClick={() => dispatch({ type: 'quantity', delta: -1 })}>−</button>
            <output aria-label="Выбранное количество" aria-live="polite">{quantity}</output>
            <button aria-label="Увеличить количество" disabled={!variant || lineTotal(variant.priceMinor, quantity + 1) === null} onClick={() => dispatch({ type: 'quantity', delta: 1 })}>+</button>
          </div>
          {quantity > 1 && <p className="product-line-total" aria-live="polite">Стоимость: {total !== null ? money.format(total / 100) : 'недоступна'}</p>}
          <button className="button-primary product-add" disabled={!canAdd} onClick={() => dispatch({ type: 'add-to-cart' })}>Добавить в корзину</button>
        </div>
        {!variant && <p className="helper product-selection-hint">{product.variants.some((item) => canBuyVariant(product, item)) ? 'Выберите фасовку перед добавлением.' : 'Нет доступных вариантов.'}</p>}
        <div className="status-message" role="status" aria-atomic="true">{notice}</div>
        <p className="helper product-categories">Категории: {categories.filter((category) => product.categoryIds.includes(category.id)).map((category) => category.name).join(', ')}</p>
      </div>
    </div>
  </section>
}
