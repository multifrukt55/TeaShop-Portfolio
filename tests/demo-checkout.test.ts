import test from 'node:test'
import assert from 'node:assert/strict'
import { legacyCatalogFixture as mockCatalog } from './fixtures/catalog.ts'
import { checkoutLimits, demoCartSummary, validateCheckout, createCheckoutDraft } from '../src/domain/demo-checkout.ts'
import { createShopReducer, createShopState, type ShopState, type ShopAction } from '../src/app/shop-state.ts'

const products = mockCatalog.getProducts()
const reduce = createShopReducer(products)
const item = { productId: 'demo-green', variantId: 'green-50', quantity: 2 }
function filled(): ShopState {
  return { ...createShopState(), cart: [{ ...item }], navigation: { ...createShopState().navigation, page: 'cart' } }
}
function journey(...actions: ShopAction[]) { return actions.reduce(reduce, filled()) }

test('пустая корзина не допускается к оформлению и предпросмотру', () => {
  const empty = { ...filled(), cart: [] }
  assert.equal(demoCartSummary([], products), null)
  const blocked = reduce(empty, { type: 'start-checkout' })
  assert.equal(blocked.navigation.page, 'cart')
  assert.match(blocked.notice, /недоступно/)
  const forced = { ...blocked, navigation: { ...blocked.navigation, page: 'checkout' as const } }
  assert.equal(reduce(forced, { type: 'review-checkout' }).navigation.page, 'checkout')
})

test('недоступные, исчезнувшие, скрытые и некорректные позиции блокируют оформление', () => {
  for (const cart of [
    [{ productId: 'demo-oolong', variantId: 'oolong-50', quantity: 1 }],
    [{ ...item, variantId: 'missing' }], [{ ...item, productId: 'missing' }],
    [{ productId: 'demo-hidden', variantId: 'hidden-50', quantity: 1 }],
    [{ ...item, quantity: 0 }], [{ ...item, quantity: NaN }], [{ ...item, quantity: Number.MAX_SAFE_INTEGER }],
  ]) {
    assert.equal(demoCartSummary(cart, products), null)
    assert.equal(reduce({ ...filled(), cart }, { type: 'start-checkout' }).navigation.page, 'cart')
  }
})

test('самовывоз не требует адреса, доставка требует город и адрес без пробелов вместо данных', () => {
  const pickup = journey({ type: 'start-checkout' }, { type: 'review-checkout' })
  assert.equal(pickup.navigation.page, 'checkout-review')
  assert.equal(pickup.checkout.draft.method, 'pickup')
  const delivery = journey({ type: 'start-checkout' }, { type: 'checkout-method', method: 'delivery' },
    { type: 'checkout-field', field: 'city', value: '   ' }, { type: 'review-checkout' })
  assert.equal(delivery.navigation.page, 'checkout')
  assert.deepEqual(validateCheckout(delivery.checkout.draft), { city: 'Укажите город.', address: 'Укажите адрес доставки.' })
  const valid = [{ type: 'checkout-field', field: 'city', value: 'Демоград' },
    { type: 'checkout-field', field: 'address', value: 'Учебная улица, дом-пример' }, { type: 'review-checkout' }] as ShopAction[]
  assert.equal(valid.reduce(reduce, delivery).navigation.page, 'checkout-review')
})

test('поля и комментарий ограничены длиной, неизвестный способ получения отвергается', () => {
  const draft = { ...createCheckoutDraft(), method: 'delivery' as const, city: 'Демоград', address: 'Пример адреса' }
  assert.ok(validateCheckout({ ...draft, city: 'x'.repeat(checkoutLimits.city + 1) }).city)
  assert.ok(validateCheckout({ ...draft, address: 'x'.repeat(checkoutLimits.address + 1) }).address)
  assert.ok(validateCheckout({ ...draft, comment: 'x'.repeat(checkoutLimits.comment + 1) }).comment)
  assert.deepEqual(validateCheckout({ ...draft, comment: 'x'.repeat(checkoutLimits.comment) }), {})
  assert.ok(validateCheckout({ ...draft, method: 'invalid' as 'pickup' }).method)
})

test('возврат к редактированию сохраняет город, адрес и комментарий', () => {
  const state = journey({ type: 'start-checkout' }, { type: 'checkout-method', method: 'delivery' },
    { type: 'checkout-field', field: 'city', value: 'Демоград' }, { type: 'checkout-field', field: 'address', value: 'Вымышленный адрес' },
    { type: 'checkout-field', field: 'comment', value: 'Пример комментария' }, { type: 'review-checkout' }, { type: 'edit-checkout' })
  assert.equal(state.navigation.page, 'checkout')
  assert.deepEqual(state.checkout.draft, { method: 'delivery', city: 'Демоград', address: 'Вымышленный адрес', comment: 'Пример комментария' })
  assert.equal(reduce(state, { type: 'review-checkout' }).navigation.page, 'checkout-review')
})

test('переключение на самовывоз сохраняет адресный черновик до перезапуска', () => {
  const state = journey({ type: 'start-checkout' }, { type: 'checkout-method', method: 'delivery' },
    { type: 'checkout-field', field: 'city', value: 'Демоград' }, { type: 'checkout-field', field: 'address', value: 'Вымышленный адрес' },
    { type: 'checkout-method', method: 'pickup' }, { type: 'review-checkout' })
  assert.equal(state.navigation.page, 'checkout-review')
  assert.equal(state.checkout.draft.method, 'pickup')
  assert.equal(state.checkout.draft.city, 'Демоград')
  assert.deepEqual(createShopState().checkout.draft, createCheckoutDraft())
})

test('предпросмотр содержит актуальные варианты, количества и точную сумму в копейках', () => {
  const summary = demoCartSummary([item, { ...item, variantId: 'green-100', quantity: 1 }], products)!
  assert.equal(summary.lines.length, 2)
  assert.equal(summary.quantity, 3)
  assert.equal(summary.lines[0].variant, '50 г')
  assert.equal(summary.lines[0].totalMinor, 70000)
  assert.equal(summary.totalMinor, 135000)
  assert.equal(demoCartSummary([{ ...item, quantity: 3 }], products)?.totalMinor, 105000)
})

test('возврат в корзину и переходы между вкладками сохраняют черновик и режим каталога', () => {
  const state = journey({ type: 'catalog-mode', mode: 'list' }, { type: 'query', query: 'зелёный' }, { type: 'toggle-category', id: 'green' },
    { type: 'start-checkout' }, { type: 'checkout-field', field: 'comment', value: 'Тест' }, { type: 'navigate', page: 'cart' },
    { type: 'navigate', page: 'profile' }, { type: 'navigate', page: 'catalog' })
  assert.deepEqual(state.navigation.catalog, { mode: 'list', locationId: null, query: 'зелёный', categoryIds: ['green'], sort: 'recommended' })
  assert.deepEqual(state.cart, [item])
  assert.equal(state.checkout.draft.comment, 'Тест')
})

test('демозавершение сохраняет корзину и не создаёт сущность заказа/номера/статуса оплаты', () => {
  const state = journey({ type: 'start-checkout' }, { type: 'review-checkout' }, { type: 'finish-demo' })
  assert.equal(state.navigation.page, 'demo-complete')
  assert.deepEqual(state.cart, [item])
  assert.deepEqual(Object.keys(state).sort(), Object.keys(createShopState()).sort())
  assert.equal('order' in state, false)
  assert.equal('orderId' in state, false)
  assert.equal('payment' in state, false)
  const noReview = journey({ type: 'start-checkout' }, { type: 'finish-demo' })
  assert.equal(noReview.navigation.page, 'checkout')
})

test('изменение состава и возврат прежнего количества всё равно требуют нового предпросмотра', () => {
  let state = journey({ type: 'start-checkout' }, { type: 'review-checkout' }, { type: 'navigate', page: 'cart' },
    { type: 'cart-quantity', ...item, delta: 1 }, { type: 'cart-quantity', ...item, delta: -1 })
  assert.equal(state.checkout.reviewedSignature, null)
  assert.deepEqual(state.cart, [item])
  state = reduce({ ...state, navigation: { ...state.navigation, page: 'checkout-review' } }, { type: 'finish-demo' })
  assert.equal(state.navigation.page, 'checkout')
  assert.match(state.notice, /Повторно/)
  state = reduce(state, { type: 'review-checkout' })
  assert.equal(reduce(state, { type: 'finish-demo' }).navigation.page, 'demo-complete')
})

test('новые цены, исчезнувшие или недоступные позиции после предпросмотра запрещают завершение', () => {
  const reviewed = journey({ type: 'start-checkout' }, { type: 'review-checkout' })
  const changedPrice = structuredClone(products)
  changedPrice.find((product) => product.id === item.productId)!.variants[0].priceMinor += 100
  const unavailable = structuredClone(products)
  unavailable.find((product) => product.id === item.productId)!.variants[0].available = false
  for (const changed of [changedPrice, unavailable, products.filter((product) => product.id !== item.productId)]) {
    const blocked = createShopReducer(changed)(reviewed, { type: 'finish-demo' })
    assert.equal(blocked.navigation.page, 'checkout')
    assert.equal(blocked.checkout.reviewedSignature, null)
    assert.deepEqual(blocked.cart, [item])
  }
})

test('добавление, удаление и очистка корзины аннулируют проверку', () => {
  const reviewed = journey({ type: 'start-checkout' }, { type: 'review-checkout' })
  const removed = [{ type: 'navigate', page: 'cart' }, { type: 'cart-remove', ...item }] as ShopAction[]
  const cleared = [{ type: 'navigate', page: 'cart' }, { type: 'cart-clear-request' }, { type: 'cart-clear-confirm' }] as ShopAction[]
  const added = [{ type: 'product', id: item.productId, origin: 'catalog' }, { type: 'select-variant', id: item.variantId }, { type: 'add-to-cart' }] as ShopAction[]
  const changedInCatalog = [{ type: 'navigate', page: 'catalog' }, { type: 'catalog-quantity', productId: item.productId, variantId: item.variantId, delta: 1 }] as ShopAction[]
  for (const actions of [removed, cleared, added, changedInCatalog]) assert.equal(actions.reduce(reduce, reviewed).checkout.reviewedSignature, null)
})
