import test from 'node:test'
import assert from 'node:assert/strict'
import { legacyCatalogFixture as mockCatalog } from './fixtures/catalog.ts'
import { catalogPurchase, catalogVariantId } from '../src/domain/catalog-purchase.ts'
import { cartTotals } from '../src/domain/cart.ts'
import { createShopReducer, createShopState, type ShopAction } from '../src/app/shop-state.ts'

const products = mockCatalog.getProducts()
const green = products.find((product) => product.id === 'demo-green')!
const reducer = createShopReducer(products)
const start = () => reducer(createShopState(), { type: 'navigate', page: 'catalog' })
const choose = (variantId: string): ShopAction => ({ type: 'catalog-variant', productId: green.id, variantId })
const step = (variantId: string, delta: -1 | 1): ShopAction => ({ type: 'catalog-quantity', productId: green.id, variantId, delta })

test('два доступных веса требуют явного выбора, даже когда один уже в корзине', () => {
  const state = reducer(start(), step('green-100', 1))
  assert.equal(catalogVariantId(green), undefined)
  assert.equal(catalogPurchase(green, undefined, state.cart, products).quantity, 0)
  assert.equal(catalogVariantId(green, state.catalogVariantIds[green.id]), 'green-100')
  assert.equal(catalogVariantId(products.find((product) => product.id === 'demo-gaba')!), 'gaba-50')
  assert.equal(catalogVariantId(products.find((product) => product.id === 'demo-black')!), 'black-50')
})

test('50 г × 2 и 100 г × 1: смена выбора не меняет корзину, цена и количество относятся к весу', () => {
  let state = [choose('green-50'), step('green-50', 1), step('green-50', 1)].reduce(reducer, start())
  const firstCart = state.cart
  state = reducer(state, choose('green-100'))
  assert.equal(state.cart, firstCart)
  let purchase = catalogPurchase(green, state.catalogVariantIds[green.id], state.cart, products)
  assert.equal(purchase.quantity, 0)
  assert.equal(purchase.variant?.priceMinor, 65000)
  state = reducer(state, step('green-100', 1))
  assert.deepEqual(cartTotals(state.cart, products), { quantity: 3, totalMinor: 135000 })
  const both = state.cart
  state = reducer(state, choose('green-50'))
  assert.equal(state.cart, both)
  purchase = catalogPurchase(green, state.catalogVariantIds[green.id], state.cart, products)
  assert.equal(purchase.quantity, 2)
  assert.equal(purchase.variant?.priceMinor, 35000)
  assert.equal(state.navigation.page, 'catalog')
})

test('уменьшение 50 г до нуля сохраняет 100 г; повторное добавление восстанавливает только 50 г', () => {
  const state = [step('green-50', 1), step('green-50', 1), step('green-100', 1), step('green-50', -1), step('green-50', -1)].reduce(reducer, start())
  assert.deepEqual(state.cart, [{ productId: green.id, variantId: 'green-100', quantity: 1 }])
  assert.deepEqual(cartTotals(state.cart, products), { quantity: 1, totalMinor: 65000 })
  assert.deepEqual(reducer(state, step('green-50', -1)).cart, state.cart)
  assert.deepEqual(reducer(state, step('green-50', 1)).cart, [...state.cart, { productId: green.id, variantId: 'green-50', quantity: 1 }])
})

test('фильтры, сортировка, вкладки и ProductDetails сохраняют выбранный вес без дублирования количества', () => {
  const actions: ShopAction[] = [choose('green-100'), { type: 'toggle-category', id: 'green' }, { type: 'query', query: 'зелёный' },
    { type: 'sort', sort: 'price' }, step('green-100', 1), { type: 'navigate', page: 'profile' },
    { type: 'navigate', page: 'catalog' }]
  let state = actions.reduce(reducer, start())
  assert.equal(state.catalogVariantIds[green.id], 'green-100')
  assert.deepEqual(state.navigation.catalog.categoryIds, ['green'])
  assert.equal(state.navigation.catalog.query, 'зелёный')
  assert.equal(state.navigation.catalog.sort, 'price')
  state = reducer(state, { type: 'product', id: green.id, origin: 'catalog' })
  assert.equal(state.selection?.variantId, 'green-100')
  state = reducer(state, { type: 'back-from-product' })
  state = reducer(reducer(state, { type: 'navigate', page: 'cart' }), { type: 'cart-remove', productId: green.id, variantId: 'green-100' })
  state = reducer(state, { type: 'navigate', page: 'catalog' })
  assert.equal(catalogPurchase(green, state.catalogVariantIds[green.id], state.cart, products).quantity, 0)
  assert.equal(state.catalogVariantIds[green.id], 'green-100')
})

test('выбор недоступного веса без строки запрещён; уже добавленный можно выбрать и убрать после потери наличия', () => {
  const changed = structuredClone(products)
  changed.find((product) => product.id === green.id)!.variants[0].available = false
  const unavailableReducer = createShopReducer(changed)
  assert.equal(unavailableReducer(start(), choose('green-50')).catalogVariantIds[green.id], undefined)
  assert.deepEqual(unavailableReducer(start(), step('green-50', 1)).cart, [])
  let state = [step('green-50', 1), step('green-50', 1), step('green-100', 1)].reduce(reducer, start())
  state = unavailableReducer(state, choose('green-50'))
  assert.equal(state.catalogVariantIds[green.id], 'green-50')
  assert.equal(unavailableReducer(state, step('green-50', 1)), state)
  state = unavailableReducer(unavailableReducer(state, step('green-50', -1)), step('green-50', -1))
  assert.deepEqual(state.cart, [{ productId: green.id, variantId: 'green-100', quantity: 1 }])
})

test('чужие/неизвестные варианты и UI-выбор вне каталога отклоняются', () => {
  const state = start()
  for (const id of ['', 'missing', 'gaba-50']) {
    assert.equal(reducer(state, choose(id)), state)
    assert.equal(reducer(state, step(id, 1)), state)
    assert.equal(reducer(state, step(id, -1)), state)
  }
  const home = createShopState()
  assert.equal(reducer(home, choose('green-50')), home)
})
