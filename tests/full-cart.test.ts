import test from 'node:test'
import assert from 'node:assert/strict'
import { legacyCatalogFixture as mockCatalog } from './fixtures/catalog.ts'
import { inspectCart, cartTotals, updateCartQuantity } from '../src/domain/cart.ts'
import { createShopReducer, createShopState, type ShopAction, type ShopState } from '../src/app/shop-state.ts'

const products = mockCatalog.getProducts()
const reduce = createShopReducer(products)
const first = { productId: 'demo-green', variantId: 'green-50', quantity: 1 }
const second = { productId: 'demo-green', variantId: 'green-100', quantity: 2 }
function filled(): ShopState {
  return { ...createShopState(), navigation: { ...createShopState().navigation, page: 'cart' }, cart: [{ ...first }, { ...second }] }
}
function journey(...actions: ShopAction[]) { return actions.reduce(reduce, filled()) }

test('увеличение/уменьшение немедленно меняет цену строки, итог и счётчик', () => {
  let state = journey({ type: 'cart-quantity', ...first, delta: 1 })
  assert.equal(state.cart[0].quantity, 2)
  assert.deepEqual(cartTotals(state.cart, products), { quantity: 4, totalMinor: 200000 })
  assert.equal(inspectCart(state.cart, products).lines[0].totalMinor, 70000)
  state = reduce(state, { type: 'cart-quantity', ...first, delta: -1 })
  assert.deepEqual(cartTotals(state.cart, products), { quantity: 3, totalMinor: 165000 })
})

test('минус при одной единице сохраняет позицию, разные варианты независимы', () => {
  const state = journey({ type: 'cart-quantity', ...first, delta: -1 })
  assert.deepEqual(state.cart, [first, second])
  const next = reduce(state, { type: 'cart-quantity', ...second, delta: 1 })
  assert.equal(next.cart[0].quantity, 1)
  assert.equal(next.cart[1].quantity, 3)
})

test('удаление одной позиции не меняет вторую и пересчитывает итог', () => {
  const state = journey({ type: 'cart-remove', ...first })
  assert.deepEqual(state.cart, [second])
  assert.deepEqual(cartTotals(state.cart, products), { quantity: 2, totalMinor: 130000 })
})

test('очистка требует подтверждения, запрос не удаляет позиции', () => {
  assert.deepEqual(journey({ type: 'cart-clear-confirm' }).cart, [first, second])
  const requested = journey({ type: 'cart-clear-request' })
  assert.equal(requested.clearCartRequested, true)
  assert.deepEqual(requested.cart, [first, second])
  const confirmed = reduce(requested, { type: 'cart-clear-confirm' })
  assert.deepEqual(confirmed.cart, [])
  assert.equal(confirmed.clearCartRequested, false)
  assert.deepEqual(inspectCart(confirmed.cart, products), { lines: [], quantity: 0, totalMinor: 0, availableTotalMinor: 0 })
})

test('отмена очистки сохраняет содержимое, позднее подтверждение ничего не удаляет', () => {
  const state = journey({ type: 'cart-clear-request' }, { type: 'cart-clear-cancel' }, { type: 'cart-clear-confirm' })
  assert.deepEqual(state.cart, [first, second])
  assert.equal(state.clearCartRequested, false)
})

test('после удаления последней позиции корзина пуста', () => {
  const state = journey({ type: 'cart-remove', ...first }, { type: 'cart-remove', ...second })
  assert.deepEqual(state.cart, [])
  assert.deepEqual(cartTotals(state.cart, products), { quantity: 0, totalMinor: 0 })
  assert.equal(reduce(state, { type: 'cart-clear-request' }).clearCartRequested, false)
})

test('карточка из корзины возвращает в корзину, сохраняя каталог и содержимое', () => {
  const state = journey({ type: 'catalog-mode', mode: 'list' }, { type: 'query', query: 'зелёный' }, { type: 'toggle-category', id: 'green' },
    { type: 'product', id: 'demo-green', origin: 'cart' }, { type: 'back-from-product' })
  assert.equal(state.navigation.page, 'cart')
  assert.deepEqual(state.navigation.catalog, { mode: 'list', query: 'зелёный', categoryIds: ['green'], locationId: null, sort: 'recommended' })
  assert.deepEqual(state.cart, [first, second])
})

test('работа с корзиной и переходы не сбрасывают режим и локацию карты', () => {
  const state = journey({ type: 'location', id: 'treasury' }, { type: 'catalog-mode', mode: 'map' }, { type: 'cart-quantity', ...first, delta: 1 },
    { type: 'navigate', page: 'profile' }, { type: 'navigate', page: 'catalog' })
  assert.equal(state.navigation.catalog.mode, 'map')
  assert.equal(state.navigation.catalog.locationId, 'treasury')
  assert.equal(state.cart[0].quantity, 2)
})

test('недоступный вариант остаётся видимым со счётчиком, исключается из суммы', () => {
  const changed = structuredClone(products)
  changed.find((item) => item.id === 'demo-green')!.variants[0].available = false
  const inspection = inspectCart([first, second], changed)
  assert.equal(inspection.lines.length, 2)
  assert.match(inspection.lines[0].problem!, /не доступен/)
  assert.equal(inspection.lines[0].totalMinor, null)
  assert.equal(inspection.quantity, 3)
  assert.equal(inspection.availableTotalMinor, 130000)
  assert.equal(inspection.totalMinor, null)
  assert.equal(cartTotals([first, second], changed), null)
  assert.equal(updateCartQuantity([first, second], changed, first, 1), null)
  // Другая доступная позиция остаётся редактируемой.
  assert.equal(updateCartQuantity([first, second], changed, second, 1)?.[1].quantity, 3)
  const state = createShopReducer(changed)(filled(), { type: 'cart-remove', ...first })
  assert.equal(cartTotals(state.cart, changed)?.totalMinor, 130000)
})

test('удалённый товар, вариант, скрытый товар не исчезают молча и могут быть удалены', () => {
  const removedProduct = products.filter((item) => item.id !== first.productId)
  const removedVariant = structuredClone(products)
  removedVariant.find((item) => item.id === first.productId)!.variants = []
  const unpublished = structuredClone(products)
  unpublished.find((item) => item.id === first.productId)!.published = false
  for (const changed of [removedProduct, removedVariant, unpublished]) {
    const inspected = inspectCart([first], changed)
    assert.ok(inspected.lines[0].problem)
    assert.equal(inspected.totalMinor, null)
    assert.equal(inspected.quantity, 1)
    assert.equal(updateCartQuantity([first], changed, first, 1), null)
    const state = createShopReducer(changed)({ ...filled(), cart: [first] }, { type: 'cart-remove', ...first })
    assert.deepEqual(state.cart, [])
  }
})

test('актуальные цены используются при пересчёте, дробные/отрицательные/NaN количества отвергаются', () => {
  const changed = structuredClone(products)
  changed.find((item) => item.id === first.productId)!.variants[0].priceMinor = 101
  assert.equal(cartTotals([first], changed)?.totalMinor, 101)
  for (const quantity of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const bad = [{ ...first, quantity }]
    assert.equal(updateCartQuantity(bad, products, first, 1), null)
    assert.equal(cartTotals(bad, products), null)
    assert.ok(inspectCart(bad, products).lines[0].problem)
  }
})

test('переполнение стоимости строки, общей суммы и счётчика не меняет корзину', () => {
  const expensive = structuredClone(products)
  expensive.find((item) => item.id === first.productId)!.variants.forEach((variant) => { variant.priceMinor = Math.floor(Number.MAX_SAFE_INTEGER / 3) })
  const items = [{ ...first }, { ...second, quantity: 1 }]
  assert.equal(updateCartQuantity(items, expensive, first, 1)?.[0].quantity, 2)
  assert.equal(updateCartQuantity([{ ...first, quantity: 2 }, { ...second, quantity: 1 }], expensive, first, 1), null)
  assert.equal(updateCartQuantity([{ ...first, quantity: 3 }], expensive, first, 1), null)
  const free = structuredClone(products)
  free.find((item) => item.id === first.productId)!.variants.forEach((variant) => { variant.priceMinor = 0 })
  assert.equal(updateCartQuantity([{ ...first, quantity: Number.MAX_SAFE_INTEGER }], free, first, 1), null)
  assert.equal(updateCartQuantity([{ ...first, quantity: Number.MAX_SAFE_INTEGER - 1 }, { ...second, quantity: 1 }], free, first, 1), null)
  assert.deepEqual(items, [first, { ...second, quantity: 1 }])
})

test('уход с экрана отменяет незавершённый запрос очистки', () => {
  const state = journey({ type: 'cart-clear-request' }, { type: 'navigate', page: 'home' }, { type: 'cart-clear-confirm' })
  assert.equal(state.clearCartRequested, false)
  assert.deepEqual(state.cart, [first, second])
})
