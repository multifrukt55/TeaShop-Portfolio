import test from 'node:test'
import assert from 'node:assert/strict'
import { legacyCatalogFixture as mockCatalog } from './fixtures/catalog.ts'
import { catalogLocations } from '../src/config/catalog-locations.ts'
import { catalogCategoryOrder, orderCatalogCategories } from '../src/config/catalog-categories.ts'
import { catalogPurchase } from '../src/domain/catalog-purchase.ts'
import { filterCatalog } from '../src/domain/catalog-query.ts'
import { cartTotals } from '../src/domain/cart.ts'
import { createNavigation, navigationReducer } from '../src/app/navigation.ts'
import { createShopReducer, createShopState, type ShopAction, type ShopState } from '../src/app/shop-state.ts'

const products = mockCatalog.getProducts()
const green = products.find((p) => p.id === 'demo-green')!
const gaba = products.find((p) => p.id === 'demo-gaba')!
const oolong = catalogLocations.find((l) => l.label === 'Долина улунов')!
const reducer = createShopReducer(products)
const journey = (...actions: ShopAction[]) => actions.reduce(reducer, createShopState())
const catalog: ShopAction = { type: 'navigate', page: 'catalog' }
const step = (delta: -1 | 1): ShopAction => ({ type: 'catalog-quantity', productId: gaba.id, variantId: 'gaba-50', delta })

test('Долина улунов → два товара; Все очищает весь контекст и возвращает весь ассортимент', () => {
  let state = navigationReducer(createNavigation(), { type: 'location', id: oolong.id })
  assert.equal(filterCatalog(products, { ...state.catalog, scope: oolong }).length, 2)
  state = navigationReducer(state, { type: 'query', query: 'улун' })
  state = navigationReducer(state, { type: 'sort', sort: 'price' })
  state = navigationReducer(state, { type: 'reset-catalog' })
  assert.deepEqual(state.catalog, { mode: 'list', locationId: null, query: '', categoryIds: [], sort: 'recommended' })
  assert.equal(filterCatalog(products, state.catalog).length, 7)
})

test('выбор категории снимает регион и сохраняет совместимые поиск/сортировку', () => {
  let state = navigationReducer(createNavigation(), { type: 'location', id: oolong.id })
  state = navigationReducer(state, { type: 'query', query: 'пуэр' })
  state = navigationReducer(state, { type: 'sort', sort: 'name' })
  state = navigationReducer(state, { type: 'toggle-category', id: 'puer' })
  assert.equal(state.catalog.locationId, null)
  assert.equal(state.catalog.query, 'пуэр')
  assert.equal(state.catalog.sort, 'name')
  assert.deepEqual(filterCatalog(products, state.catalog).map((p) => p.id), ['demo-puer'])
})

test('крестик снимает только регион; карта и вкладки сохраняют оставшийся контекст', () => {
  const state = journey(catalog, { type: 'toggle-category', id: 'oolong' }, { type: 'location', id: oolong.id },
    { type: 'query', query: 'габба' }, { type: 'sort', sort: 'price' }, { type: 'catalog-mode', mode: 'map' },
    { type: 'navigate', page: 'profile' }, catalog, { type: 'catalog-mode', mode: 'list' })
  assert.equal(state.navigation.catalog.locationId, oolong.id)
  const cleared = reducer(state, { type: 'clear-location' })
  assert.deepEqual(cleared.navigation.catalog, { ...state.navigation.catalog, locationId: null })
})

test('управляемый чайный порядок, посуда и неизвестные категории в конце без изменения источника', () => {
  const source = [{ id: 'new-a', name: 'Новое A' }, ...[...mockCatalog.getCategories()].reverse(), { id: 'new-b', name: 'Новое B' }]
  const snapshot = structuredClone(source)
  assert.deepEqual(orderCatalogCategories(source).map((c) => c.id), [...catalogCategoryOrder, 'new-a', 'new-b'])
  assert.deepEqual(source, snapshot)
})

test('количество в каталоге 0 → 1 → 2 → 3 → 2 → 1 → 0, суммы берутся из общей корзины', () => {
  let state = journey(catalog)
  for (const count of [1, 2, 3, 2, 1, 0]) {
    const old = state.cart[0]?.quantity ?? 0
    state = reducer(state, step(count > old ? 1 : -1))
    assert.deepEqual(cartTotals(state.cart, products), { quantity: count, totalMinor: 48000 * count })
    const purchase = catalogPurchase(gaba, 'gaba-50', state.cart, products)
    assert.equal(purchase.quantity, count)
    assert.equal(state.notice, '')
  }
  assert.deepEqual(state.cart, [])
})

test('изменения на экране корзины немедленно отражаются в каталоге и наоборот', () => {
  let state = journey(catalog, step(1), step(1), { type: 'navigate', page: 'cart' },
    { type: 'cart-quantity', productId: gaba.id, variantId: 'gaba-50', delta: 1 }, catalog)
  let purchase = catalogPurchase(gaba, 'gaba-50', state.cart, products)
  assert.equal(purchase.quantity, 3)
  state = reducer(state, step(-1))
  assert.equal(state.cart[0].quantity, 2)
  state = reducer(reducer(state, { type: 'navigate', page: 'cart' }), { type: 'cart-remove', productId: gaba.id, variantId: 'gaba-50' })
  purchase = catalogPurchase(gaba, 'gaba-50', state.cart, products)
  assert.equal(purchase.quantity, 0)
})

test('выбор фасовки в ProductDetails сохраняется при возврате в каталог', () => {
  let state = journey(catalog, { type: 'product', id: green.id, origin: 'catalog' })
  assert.equal(state.selection?.variantId, null)
  state = reducer(state, { type: 'add-to-cart' })
  assert.deepEqual(state.cart, [])
  state = reducer(state, { type: 'select-variant', id: 'green-100' })
  state = reducer(reducer(state, { type: 'add-to-cart' }), { type: 'back-from-product' })
  assert.equal(state.catalogVariantIds[green.id], 'green-100')
  assert.equal(catalogPurchase(green, state.catalogVariantIds[green.id], state.cart, products).quantity, 1)
  state = reducer(state, { type: 'catalog-quantity', productId: green.id, variantId: 'green-100', delta: 1 })
  assert.deepEqual(state.cart, [{ productId: green.id, variantId: 'green-100', quantity: 2 }])
  state = reducer(state, { type: 'product', id: green.id, origin: 'catalog' })
  assert.equal(state.selection?.variantId, 'green-100')
})

test('недоступный вариант нельзя увеличивать, но можно уменьшить и удалить', () => {
  const changed = structuredClone(products)
  changed.find((p) => p.id === gaba.id)!.variants[1].available = false
  const reduceChanged = createShopReducer(changed)
  let state = journey(catalog, step(1), step(1), step(1))
  assert.deepEqual(reduceChanged(state, step(1)).cart, state.cart)
  for (const count of [2, 1, 0]) {
    state = reduceChanged(state, step(-1))
    assert.equal(state.cart[0]?.quantity ?? 0, count)
  }
})

test('каталог не увеличивает количество при недопустимой цене или переполнении', () => {
  for (const price of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    const changed = [{ ...gaba, variants: [{ ...gaba.variants[1], priceMinor: price }] }]
    const state: ShopState = [catalog, step(1)].reduce(createShopReducer(changed), createShopState())
    assert.deepEqual(state.cart, [])
  }
  const changed = [{ ...gaba, variants: [{ ...gaba.variants[1], priceMinor: Number.MAX_SAFE_INTEGER }] }]
  const state = [catalog, step(1), step(1)].reduce(createShopReducer(changed), createShopState())
  assert.equal(state.cart[0].quantity, 1)
})
