import { useEffect, useRef, type Dispatch } from 'react'
import type { Product } from '../domain/catalog'
import { checkoutLimits, demoCartSummary, validateCheckout } from '../domain/demo-checkout'
import { storeConfig } from '../config/store'
import type { ShopAction, ShopState } from './shop-state'
import { Icon } from './ui'

const money = new Intl.NumberFormat(storeConfig.locale, { style: 'currency', currency: storeConfig.currency })

export function DemoCheckout({ shop, products, dispatch, onCart }: {
  shop: ShopState
  products: readonly Product[]
  dispatch: Dispatch<ShopAction>
  onCart: () => void
}) {
  const { draft, attempted, reviewedSignature } = shop.checkout
  const errors = attempted ? validateCheckout(draft) : {}
  const summary = demoCartSummary(shop.cart, products)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (attempted) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [attempted])

  if (shop.navigation.page === 'demo-complete') return (
    <section className="card empty-state">
      <span className="empty-mark"><Icon name="cup" /></span>
      <span className="eyebrow">Конец демосценария</span>
      <h2>Это демонстрация оформления. Заказ не создан и не отправлен менеджеру.</h2>
      <p>Данные никуда не отправлены. Корзина сохранена — вы можете вернуться к ней.</p>
      <button className="button-primary" onClick={onCart}>Вернуться в корзину</button>
    </section>
  )

  if (shop.navigation.page === 'checkout-review') return (
    <div className="section-stack">
      <section className="card" aria-labelledby="review-items-title">
        <span className="eyebrow">Шаг 2 из 2 · предпросмотр</span>
        <h2 id="review-items-title">Проверьте товары</h2>
        {summary ? <>
          <ul className="cart-summary">{summary.lines.map((line) => <li key={`${line.productId}:${line.variantId}`}>
            <strong>{line.name}</strong><p>{line.variant} × {line.quantity}</p>
            <p>Цена за единицу: {money.format(line.priceMinor / 100)}. Стоимость: {money.format(line.totalMinor / 100)}</p>
          </li>)}</ul>
          <p>Всего единиц: {summary.quantity}</p>
          <p className="total-price"><span>Стоимость товаров</span><strong>{money.format(summary.totalMinor / 100)}</strong></p>
        </> : <p role="alert">Корзина пуста или содержит недоступные/некорректные позиции.</p>}
        {(!summary || reviewedSignature !== summary.signature) && <p role="alert">Корзина изменилась. Вернитесь к форме и заново проверьте актуальные данные.</p>}
      </section>
      <section className="card checkout-summary">
        <h2>Получение и комментарий</h2>
        <p>Способ получения: {draft.method === 'delivery' ? 'Доставка' : 'Самовывоз'}</p>
        {draft.method === 'delivery' ? <><p>Город: {draft.city.trim()}</p><p>Адрес доставки: {draft.address.trim()}</p></> : <p>Точный адрес самовывоза будет уточнён менеджером при реальном заказе.</p>}
        {draft.comment.trim() && <p className="checkout-comment">Комментарий: {draft.comment.trim()}</p>}
        <p>Доставка рассчитывается отдельно после согласования. В итог включены только товары.</p>
        <p>Оплата появится позже. Платёж не производится.</p>
        <p className="info-note">Это демонстрация: Telegram-авторизация не подключена, заказ не будет создан или отправлен.</p>
        <div className="action-stack">
          <button onClick={() => dispatch({ type: 'edit-checkout' })}>Изменить данные</button>
          <button className="button-primary" disabled={!summary || reviewedSignature !== summary.signature} onClick={() => dispatch({ type: 'finish-demo' })}>Завершить демонстрацию</button>
          <button className="button-quiet" onClick={onCart}>Вернуться в корзину</button>
        </div>
      </section>
    </div>
  )

  return (
    <form ref={form} noValidate autoComplete="off" className="card checkout-form" onSubmit={(event) => {
      event.preventDefault()
      dispatch({ type: 'review-checkout' })
      window.scrollTo({ top: 0 })
    }}>
      <span className="eyebrow">Шаг 1 из 2 · получение</span>
      <p className="info-note">Демонстрационное оформление: данные никуда не отправляются и хранятся только до перезапуска приложения. Вводите вымышленные данные.</p>
      <fieldset className="product-variants">
        <legend>Способ получения</legend>
        <label className="variant-option"><input type="radio" name="receiving-method" checked={draft.method === 'pickup'} onChange={() => dispatch({ type: 'checkout-method', method: 'pickup' })} />Самовывоз</label>
        <label className="variant-option"><input type="radio" name="receiving-method" checked={draft.method === 'delivery'} onChange={() => dispatch({ type: 'checkout-method', method: 'delivery' })} />Доставка</label>
      </fieldset>
      {draft.method === 'pickup' ? <p>Точный адрес самовывоза будет уточнён менеджером при реальном заказе.</p> : <>
        <label htmlFor="checkout-city">Город <span className="muted">(обязательно)</span></label>
        <input id="checkout-city" type="text" value={draft.city} required maxLength={checkoutLimits.city} autoComplete="off" enterKeyHint="next"
          aria-invalid={!!errors.city} aria-describedby={errors.city ? 'checkout-city-error' : undefined}
          onChange={(event) => dispatch({ type: 'checkout-field', field: 'city', value: event.target.value })} />
        {errors.city && <p id="checkout-city-error" className="field-error">{errors.city}</p>}
        <label htmlFor="checkout-address">Адрес доставки <span className="muted">(обязательно)</span></label>
        <textarea id="checkout-address" value={draft.address} required maxLength={checkoutLimits.address} rows={3} autoComplete="off"
          aria-invalid={!!errors.address} aria-describedby={errors.address ? 'checkout-address-error' : undefined}
          onChange={(event) => dispatch({ type: 'checkout-field', field: 'address', value: event.target.value })} />
        {errors.address && <p id="checkout-address-error" className="field-error">{errors.address}</p>}
        <p>Стоимость доставки неизвестна заранее и согласовывается отдельно.</p>
      </>}
      <section className="contact-note" aria-labelledby="checkout-contact-title">
        <h2 id="checkout-contact-title">Связь через Telegram</h2>
        <p>После оформления реального заказа менеджер свяжется с покупателем через Telegram. Проверенная Telegram-авторизация ещё не подключена; сейчас вы не авторизованы.</p>
      </section>
      <label htmlFor="checkout-comment">Комментарий к заказу <span className="muted">(необязательно, до {checkoutLimits.comment} символов)</span></label>
      <textarea id="checkout-comment" value={draft.comment} maxLength={checkoutLimits.comment} rows={4} autoComplete="off"
        aria-invalid={!!errors.comment} aria-describedby={errors.comment ? 'checkout-comment-error' : undefined}
        onChange={(event) => dispatch({ type: 'checkout-field', field: 'comment', value: event.target.value })} />
      {errors.comment && <p id="checkout-comment-error" className="field-error">{errors.comment}</p>}
      {!summary && <p role="alert">Оформление недоступно: проверьте состав, наличие и суммы в корзине.</p>}
      {shop.notice && <p role="alert">{shop.notice}</p>}
      <button className="button-primary" type="submit" disabled={!summary}>Проверить заказ<Icon name="arrow" /></button>
      <button className="button-quiet" type="button" onClick={onCart}>Вернуться в корзину</button>
    </form>
  )
}
