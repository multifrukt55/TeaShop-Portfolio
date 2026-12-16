import test from 'node:test'
import assert from 'node:assert/strict'
import { legacyCatalogFixture as mockCatalog } from './fixtures/catalog.ts'
import { addToCart, cartTotals, changeQuantity, initialSelection, lineTotal } from '../src/domain/cart.ts'
import { createShopReducer, createShopState, type ShopAction } from '../src/app/shop-state.ts'

const products = mockCatalog.getProducts()
const green = products.find((item) => item.id === 'demo-green')!
const gaba = products.find((item) => item.id === 'demo-gaba')!
const oolong = products.find((item) => item.id === 'demo-oolong')!
const reduce = createShopReducer(products)
function journey(...actions: ShopAction[]) { return actions.reduce(reduce, createShopState()) }
const openGreen: ShopAction[] = [{ type: 'product', id: green.id, origin: 'catalog' }, { type: 'select-variant', id: 'green-50' }]

test('автоматически выбирается первый доступный вариант, а не первый в списке', () => {
  const state = journey({ type: 'product', id: gaba.id, origin: 'catalog' })
  assert.deepEqual(state.selection, { variantId: 'gaba-50', quantity: 1 })
  assert.deepEqual(initialSelection(oolong), { variantId: null, quantity: 1 })
})

test('недоступный вариант не выбирается и не добавляется даже в обход UI', () => {
  const state = journey({ type: 'product', id: gaba.id, origin: 'catalog' }, { type: 'select-variant', id: 'gaba-25' }, { type: 'add-to-cart' })
  assert.equal(state.cart[0].variantId, 'gaba-50')
  assert.equal(addToCart([], products, { productId: gaba.id, variantId: 'gaba-25', quantity: 1 }), null)
  const unavailable = journey({ type: 'product', id: oolong.id, origin: 'catalog' }, { type: 'add-to-cart' })
  assert.deepEqual(unavailable.cart, [])
  assert.match(unavailable.notice, /недоступно/)
})

test('количество увеличивается и уменьшается, минимум один', () => {
  const state = journey(...openGreen, { type: 'quantity', delta: -1 }, { type: 'quantity', delta: 1 }, { type: 'quantity', delta: 1 }, { type: 'quantity', delta: -1 })
  assert.equal(state.selection?.quantity, 2)
  assert.equal(changeQuantity(1, -1, 35000), 1)
  assert.equal(changeQuantity(Number.MAX_SAFE_INTEGER, 1, 0), Number.MAX_SAFE_INTEGER)
})

test('стоимость выбранного варианта и нескольких единиц считается в целых копейках', () => {
  const state = journey(...openGreen, { type: 'select-variant', id: 'green-100' }, { type: 'quantity', delta: 1 }, { type: 'add-to-cart' })
  assert.deepEqual(cartTotals(state.cart, products), { quantity: 2, totalMinor: 130000 })
  assert.equal(lineTotal(101, 3), 303)
  assert.equal(lineTotal(0, 3), 0)
})

test('повторные добавления объединяют одинаковые товар и вариант', () => {
  const state = journey(...openGreen, { type: 'quantity', delta: 1 }, { type: 'add-to-cart' }, { type: 'add-to-cart' }, { type: 'add-to-cart' })
  assert.deepEqual(state.cart, [{ productId: green.id, variantId: 'green-50', quantity: 6 }])
  assert.match(state.notice, /В корзине единиц: 6/)
})

test('разные варианты одного товара и разные товары остаются разными позициями', () => {
  const state = journey(...openGreen, { type: 'add-to-cart' }, { type: 'select-variant', id: 'green-100' }, { type: 'add-to-cart' },
    { type: 'product', id: 'demo-cup', origin: 'catalog' }, { type: 'add-to-cart' })
  assert.equal(state.cart.length, 3)
  assert.deepEqual(cartTotals(state.cart, products), { quantity: 3, totalMinor: 160000 })
})

test('корзина сохраняется через все вкладки, заказы и просмотр других товаров', () => {
  let state = journey(...openGreen, { type: 'add-to-cart' })
  const saved = structuredClone(state.cart)
  for (const page of ['home', 'catalog', 'cart', 'profile', 'orders'] as const) {
    state = reduce(state, { type: 'navigate', page })
    assert.deepEqual(state.cart, saved)
  }
  state = reduce(state, { type: 'product', id: 'demo-cup', origin: 'catalog' })
  assert.deepEqual(state.cart, saved)
  assert.deepEqual(createShopState().cart, [])
})

test('после добавления возврат в каталог сохраняет режим, поиск и категорию', () => {
  const state = journey({ type: 'navigate', page: 'catalog' }, { type: 'catalog-mode', mode: 'list' },
    { type: 'query', query: 'зелёный' }, { type: 'toggle-category', id: 'green' }, ...openGreen,
    { type: 'add-to-cart' }, { type: 'back-from-product' })
  assert.equal(state.navigation.page, 'catalog')
  assert.deepEqual(state.navigation.catalog, { mode: 'list', locationId: null, query: 'зелёный', categoryIds: ['green'], sort: 'recommended' })
  assert.equal(state.cart.length, 1)
})

test('возврат после добавления из локации или с Главной сохраняет исходный контекст', () => {
  const locationState = journey({ type: 'navigate', page: 'catalog' }, { type: 'location', id: 'treasury' }, ...openGreen,
    { type: 'add-to-cart' }, { type: 'back-from-product' })
  assert.equal(locationState.navigation.catalog.locationId, 'treasury')
  assert.equal(locationState.navigation.catalog.mode, 'list')
  const homeState = journey({ type: 'product', id: green.id, origin: 'home' }, { type: 'add-to-cart' }, { type: 'back-from-product' })
  assert.equal(homeState.navigation.page, 'home')
  assert.equal(homeState.cart.length, 1)
})

test('другой товар сбрасывает вариант, количество и подтверждение добавления', () => {
  const state = journey(...openGreen, { type: 'select-variant', id: 'green-100' }, { type: 'quantity', delta: 1 }, { type: 'add-to-cart' },
    { type: 'product', id: 'demo-cup', origin: 'catalog' })
  assert.deepEqual(state.selection, { variantId: 'cup-one', quantity: 1 })
  assert.equal(state.notice, '')
  assert.equal(state.cart[0].quantity, 2)
})

test('повторный явный выбор в карточке сохраняет количество добавления один', () => {
  const state = journey(...openGreen, { type: 'select-variant', id: 'green-100' }, { type: 'quantity', delta: 1 },
    { type: 'back-from-product' }, ...openGreen)
  assert.deepEqual(state.selection, { variantId: 'green-50', quantity: 1 })
})

test('некорректные числа, цены и переполнение отвергаются без изменения корзины', () => {
  for (const quantity of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(addToCart([], products, { productId: green.id, variantId: 'green-50', quantity }), null)
  }
  for (const price of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.equal(lineTotal(price, 1), null)
  assert.equal(lineTotal(Number.MAX_SAFE_INTEGER, 2), null)
  const expensive = { ...green, variants: [{ ...green.variants[0], priceMinor: Number.MAX_SAFE_INTEGER }] }
  const items = [{ productId: green.id, variantId: 'green-50', quantity: 1 }]
  const saved = structuredClone(items)
  assert.equal(addToCart(items, [expensive], items[0]), null)
  assert.deepEqual(items, saved)
})

test('проверяется переполнение общей суммы и счётчика, не только одной позиции', () => {
  const expensive = products.map((product) => ({ ...product, variants: product.variants.map((variant) => ({ ...variant, priceMinor: Number.MAX_SAFE_INTEGER })) }))
  const first = [{ productId: green.id, variantId: 'green-50', quantity: 1 }]
  assert.equal(addToCart(first, expensive, { productId: green.id, variantId: 'green-100', quantity: 1 }), null)
  const free = [{ ...green, variants: green.variants.map((variant) => ({ ...variant, priceMinor: 0 })) }]
  assert.equal(addToCart([{ ...first[0], quantity: Number.MAX_SAFE_INTEGER }], free, { ...first[0], variantId: 'green-100' }), null)
})

test('скрытые, неизвестные товары и чужие варианты не добавляются', () => {
  assert.equal(addToCart([], products, { productId: 'demo-hidden', variantId: 'hidden-50', quantity: 1 }), null)
  assert.equal(addToCart([], products, { productId: 'missing', variantId: 'green-50', quantity: 1 }), null)
  assert.equal(addToCart([], products, { productId: green.id, variantId: 'cup-one', quantity: 1 }), null)
  const state = journey({ type: 'product', id: 'demo-hidden', origin: 'catalog' }, { type: 'add-to-cart' })
  assert.deepEqual(state.cart, [])
})

test('добавление из каталога сохраняет фильтры и объединяет одинаковый вариант', () => {
  const state = journey({ type: 'navigate', page: 'catalog' }, { type: 'catalog-mode', mode: 'list' },
    { type: 'query', query: 'габба' }, { type: 'catalog-quantity', productId: gaba.id, variantId: 'gaba-50', delta: 1 }, { type: 'catalog-quantity', productId: gaba.id, variantId: 'gaba-50', delta: 1 })
  assert.deepEqual(state.cart, [{ productId: gaba.id, variantId: 'gaba-50', quantity: 2 }])
  assert.equal(state.navigation.page, 'catalog')
  assert.equal(state.navigation.catalog.query, 'габба')
})

test('добавление без явного variantId не выбирает произвольную фасовку', () => {
  const state = journey({ type: 'navigate', page: 'catalog' }, { type: 'catalog-quantity', productId: green.id, variantId: '', delta: 1 })
  assert.deepEqual(state.cart, [])
})

test('быстрое добавление отклоняет скрытые, недоступные, неизвестные товары и вызов вне каталога', () => {
  for (const [id, variantId] of [['demo-hidden', 'hidden-50'], [oolong.id, 'oolong-50'], ['missing', 'green-50']]) {
    assert.deepEqual(journey({ type: 'navigate', page: 'catalog' }, { type: 'catalog-quantity', productId: id, variantId, delta: 1 }).cart, [])
  }
  assert.deepEqual(journey({ type: 'catalog-quantity', productId: gaba.id, variantId: 'gaba-50', delta: 1 }).cart, [])
})

test('быстрое добавление повторяет проверку безопасного общего итога', () => {
  const expensive = { ...gaba, variants: [{ ...gaba.variants[1], priceMinor: Number.MAX_SAFE_INTEGER }] }
  const reducer = createShopReducer([expensive])
  const first = reducer(reducer(createShopState(), { type: 'navigate', page: 'catalog' }), { type: 'catalog-quantity', productId: expensive.id, variantId: 'gaba-50', delta: 1 })
  const second = reducer(first, { type: 'catalog-quantity', productId: expensive.id, variantId: 'gaba-50', delta: 1 })
  assert.deepEqual(second.cart, first.cart)
  assert.equal(second.cart[0].quantity, 1)
})
