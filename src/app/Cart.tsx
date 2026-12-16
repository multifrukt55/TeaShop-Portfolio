import { useEffect, useRef, type Dispatch } from 'react'
import type { Product } from '../domain/catalog'
import { inspectCart, updateCartQuantity } from '../domain/cart'
import { storeConfig } from '../config/store'
import type { ShopAction, ShopState } from './shop-state'
import { Icon } from './ui'
import { ProductImage } from './ProductImage'

const money = new Intl.NumberFormat(storeConfig.locale, { style: 'currency', currency: storeConfig.currency })

export function Cart({ shop, products, dispatch, onCatalog, onOpenProduct }: {
  shop: ShopState
  products: readonly Product[]
  dispatch: Dispatch<ShopAction>
  onCatalog: () => void
  onOpenProduct: (id: string) => void
}) {
  const { cart, notice, clearCartRequested } = shop
  const inspection = inspectCart(cart, products)
  const dialog = useRef<HTMLDialogElement>(null)
  const emptyHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (clearCartRequested) element.showModal()
    else element.close()
    return () => element.close()
  }, [clearCartRequested])
  useEffect(() => { if (!cart.length) emptyHeading.current?.focus() }, [cart.length])

  return (
    <div className="cart-view">
      {!cart.length ? (
        <section className="card empty-state">
          <span className="empty-mark"><Icon name="cart" /></span>
          <h2 ref={emptyHeading} tabIndex={-1}>Корзина пуста</h2>
          <p>Выберите товар в каталоге и добавьте подходящий вариант в корзину.</p>
          <button className="button-primary" onClick={onCatalog}>Перейти в каталог</button>
        </section>
      ) : (
        <>
          <div className="cart-items">
            {inspection.lines.map(({ item, product, variant, problem, totalMinor }) => {
              const label = `${product?.name ?? item.productId}, ${variant?.name ?? item.variantId}`
              return (
                <article className="card cart-item" key={`${item.productId}:${item.variantId}`} aria-label={label}>
                  <ProductImage product={product} thumbnail />
                  <div className="cart-item-description">
                    <h2>{product?.published ? <button className="product-link" onClick={() => onOpenProduct(product.id)}>{product.name}</button> : 'Товар недоступен'}</h2>
                    <p className="cart-unit"><span>{variant?.name ?? `недоступен (${item.variantId})`}</span>
                      {!problem && <span>{money.format(variant!.priceMinor / 100)} / {variant!.name}</span>}</p>
                  </div>
                  <div className="cart-item-controls">
                    <div className="quantity-control" role="group" aria-label={`Количество: ${label}`}>
                      <button aria-label={`Уменьшить количество: ${label}`} disabled={!!problem || item.quantity <= 1}
                        onClick={() => dispatch({ type: 'cart-quantity', ...item, delta: -1 })}>−</button>
                      <output aria-label={`Единиц: ${label}`}>{Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : 'Некорректное количество'}</output>
                      <button aria-label={`Увеличить количество: ${label}`} disabled={!!problem || updateCartQuantity(cart, products, item, 1) === null}
                        onClick={() => dispatch({ type: 'cart-quantity', ...item, delta: 1 })}>+</button>
                    </div>
                    <p className="line-price"><span className="sr-only">Стоимость позиции: </span><strong>{totalMinor !== null ? money.format(totalMinor / 100) : 'недоступна'}</strong></p>
                    <button className="button-danger cart-remove" aria-label={`Удалить: ${label}`} onClick={() => dispatch({ type: 'cart-remove', ...item })}><Icon name="trash" /></button>
                  </div>
                  {problem && <p className="cart-warning" role="alert">{problem} Позиция исключена из расчёта. Удалите её, чтобы продолжить.</p>}
                </article>
              )
            })}
          </div>
          <section className="card cart-totals" aria-labelledby="cart-totals-title">
            <h2 id="cart-totals-title">Итого</h2>
            <div aria-live="polite" aria-atomic="true">
              <div className="cart-counts"><span>Позиций: {cart.length}</span><span>Упаковок: {inspection.quantity ?? 'недоступно'}</span></div>
              <p className="total-price"><span>Сумма товаров</span><strong>{inspection.totalMinor !== null ? money.format(inspection.totalMinor / 100) : 'недоступна'}</strong></p>
            </div>
            {inspection.totalMinor === null && <p className="cart-warning" role="alert">В корзине есть недоступные позиции или некорректные суммы. Удалите проблемные позиции; такая корзина не может быть оформлена.</p>}
            <p className="helper">Доставка согласуется отдельно. Корзина хранится до перезапуска.</p>
            <div className="cart-actions">
              <button className="button-primary" disabled={inspection.totalMinor === null} onClick={() => dispatch({ type: 'start-checkout' })}>Оформить заказ</button>
              <button className="button-danger" aria-label="Очистить корзину" onClick={() => dispatch({ type: 'cart-clear-request' })}>Очистить</button>
            </div>
          </section>
        </>
      )}
      <div className="status-message" role="status" aria-atomic="true">{notice}</div>
      <dialog ref={dialog} className="clear-cart-dialog" aria-labelledby="clear-cart-title" aria-describedby="clear-cart-description"
        onCancel={(event) => { event.preventDefault(); dispatch({ type: 'cart-clear-cancel' }) }}>
        <h2 id="clear-cart-title">Очистить корзину?</h2>
        <p id="clear-cart-description">Все позиции будут удалены. Их можно будет добавить заново из каталога.</p>
        <div className="dialog-actions">
          <button autoFocus onClick={() => dispatch({ type: 'cart-clear-cancel' })}>Отмена</button>
          <button className="button-danger" onClick={() => dispatch({ type: 'cart-clear-confirm' })}>Подтвердить очистку</button>
        </div>
      </dialog>
    </div>
  )
}
