import test from 'node:test'
import assert from 'node:assert/strict'
import { createNavigation, navigationReducer, type NavigationAction } from '../src/app/navigation.ts'
import { catalogPrice, filterCatalog, sortCatalog } from '../src/domain/catalog-query.ts'
import { legacyCatalogFixture as mockCatalog } from './fixtures/catalog.ts'
import { catalogLocations } from '../src/config/catalog-locations.ts'
import { storeConfig } from '../src/config/store.ts'
import { pickRandomProduct } from '../src/domain/random-product.ts'

const products = mockCatalog.getProducts()
function journey(...actions: NavigationAction[]) {
  return actions.reduce(navigationReducer, createNavigation())
}

test('список сохраняется после Главной, Профиля, заказов и Корзины', () => {
  for (const page of ['home', 'profile', 'orders', 'cart'] as const) {
    const state = journey({ type: 'navigate', page: 'catalog' }, { type: 'catalog-mode', mode: 'list' },
      { type: 'navigate', page }, { type: 'navigate', page: 'catalog' })
    assert.equal(state.page, 'catalog')
    assert.equal(state.catalog.mode, 'list')
  }
})

test('после перехода обратно на карту она сохраняется между вкладками', () => {
  const state = journey({ type: 'catalog-mode', mode: 'list' }, { type: 'catalog-mode', mode: 'map' },
    { type: 'navigate', page: 'cart' }, { type: 'navigate', page: 'catalog' })
  assert.equal(state.catalog.mode, 'map')
})

test('новый запуск начинает с карты независимо от предыдущего состояния', () => {
  const previous = journey({ type: 'catalog-mode', mode: 'list' })
  const next = createNavigation()
  assert.equal(previous.catalog.mode, 'list')
  assert.equal(next.catalog.mode, 'map')
  assert.equal(next.catalog.locationId, null)
  assert.equal(next.catalog.query, '')
})

test('товар из списка возвращает поиск, категорию и режим', () => {
  const state = journey({ type: 'navigate', page: 'catalog' }, { type: 'catalog-mode', mode: 'list' },
    { type: 'query', query: 'пиала' }, { type: 'toggle-category', id: 'teaware' },
    { type: 'product', id: 'demo-cup', origin: 'catalog' }, { type: 'back-from-product' })
  assert.equal(state.page, 'catalog')
  assert.deepEqual(state.catalog, { mode: 'list', locationId: null, query: 'пиала', categoryIds: ['teaware'], sort: 'recommended' })
})

test('локация открывает список; карточка и вкладки сохраняют регион, возврат к карте не сбрасывает его', () => {
  for (const mode of ['map', 'list'] as const) {
    const state = journey({ type: 'catalog-mode', mode }, { type: 'location', id: 'treasury' },
      { type: 'product', id: 'demo-puer', origin: 'catalog' }, { type: 'back-from-product' },
      { type: 'navigate', page: 'home' }, { type: 'navigate', page: 'catalog' })
    assert.equal(state.catalog.mode, 'list')
    assert.equal(state.catalog.locationId, 'treasury')
    assert.equal(navigationReducer(state, { type: 'catalog-mode', mode: 'map' }).catalog.locationId, 'treasury')
    assert.equal(navigationReducer(state, { type: 'clear-location' }).catalog.locationId, null)
  }
})

test('товар с Главной возвращает на Главную, сохраняя каталог', () => {
  const state = journey({ type: 'catalog-mode', mode: 'list' },
    { type: 'product', id: 'demo-green', origin: 'home' }, { type: 'back-from-product' })
  assert.equal(state.page, 'home')
  assert.equal(state.catalog.mode, 'list')
})

test('поиск игнорирует регистр и пробелы, фильтр пересекается с поиском', () => {
  const result = filterCatalog(products, { query: '  ПИАЛА  ', categoryIds: ['teaware'] })
  assert.deepEqual(result.map((item) => item.id), ['demo-cup'])
  assert.equal(filterCatalog(products, { query: 'пиала', categoryIds: ['green'] }).length, 0)
  assert.equal(filterCatalog(products, { query: 'несуществующий', categoryIds: [] }).length, 0)
})

test('скрытые товары не видны, недоступные товары видны с наличием в UI', () => {
  const result = filterCatalog(products, { query: '', categoryIds: [] })
  assert.ok(!result.some((item) => item.id === 'demo-hidden'))
  assert.ok(result.some((item) => item.id === 'demo-oolong'))
})

test('все 10 локаций имеют корректные связи; сокровищница — категория Другое', () => {
  const categoryIds = mockCatalog.getCategories().map((item) => item.id)
  assert.equal(catalogLocations.length, 10)
  assert.equal(new Set(catalogLocations.map((item) => item.id)).size, 10)
  for (const location of catalogLocations) {
    assert.ok(location.categoryIds?.length || location.productIds?.length)
    assert.ok(location.categoryIds?.every((id) => categoryIds.includes(id)) ?? true)
    assert.ok(location.productIds?.every((id) => products.some((item) => item.id === id)) ?? true)
    const result = filterCatalog(products, { query: '', categoryIds: [], scope: location })
    assert.ok(result.every((item) => item.published))
  }
  const treasury = catalogLocations.find((item) => item.id === 'treasury')!
  assert.deepEqual(treasury.categoryIds, ['other'])
  assert.equal(treasury.productIds, undefined)
  assert.equal(filterCatalog(products, { query: '', categoryIds: [], scope: treasury }).length, 0)
  assert.equal(filterCatalog(products, { query: '', categoryIds: ['white'] }).length, 0)
})

test('случайный чай не выбирает посуду, скрытый товар или недоступный вариант и не повторяется', () => {
  const pool = products.filter((item) => item.categoryIds.some((id) => storeConfig.randomProductCategoryIds.includes(id)))
  assert.ok(!pool.some((item) => item.id === 'demo-cup'))
  let previous: string | undefined
  for (let i = 0; i < 100; i++) {
    const selected = pickRandomProduct(pool, previous)!
    assert.ok(selected.published && selected.variants.some((variant) => variant.available))
    assert.notEqual(selected.id, previous)
    previous = selected.id
  }
  assert.equal(pickRandomProduct([]), undefined)
  assert.equal(pickRandomProduct([products[0]], products[0].id)?.id, products[0].id)
})


test('сортировки используют имя, цену строки и наличие, не меняют исходный каталог', () => {
  const pool = filterCatalog(products, { query: '', categoryIds: [] })
  const original = pool.map((p) => p.id)
  const named = sortCatalog(pool, 'name')
  assert.deepEqual(named.map((p) => p.name), pool.map((p) => p.name).sort((a, b) => a.localeCompare(b, 'ru')))
  const priced = sortCatalog(pool, 'price').map((p) => catalogPrice(p) ?? Infinity)
  assert.deepEqual(priced, [...priced].sort((a, b) => a - b))
  const stock = sortCatalog(pool, 'available').map((p) => p.variants.some((v) => v.available))
  assert.ok(stock.lastIndexOf(true) < stock.indexOf(false))
  assert.deepEqual(sortCatalog(pool, 'recommended').map((p) => p.id), original)
  assert.deepEqual(pool.map((p) => p.id), original)
  assert.equal(catalogPrice(products.find((p) => p.id === 'demo-gaba')!), 48000)
  assert.equal(catalogPrice(products.find((p) => p.id === 'demo-oolong')!), 45000)
  const noPrice = { ...pool[0], id: 'no-price', variants: [] }
  assert.equal(catalogPrice(noPrice), null)
  assert.equal(sortCatalog([noPrice, pool[0]], 'price').at(-1)?.id, 'no-price')
})

test('регион пересекается с поиском/категорией/сортировкой, возврат к карте сохраняет контекст', () => {
  const state = journey({ type: 'toggle-category', id: 'puer' }, { type: 'location', id: 'puer-island' }, { type: 'query', query: 'пуэр' }, { type: 'sort', sort: 'price' },
    { type: 'catalog-mode', mode: 'map' }, { type: 'catalog-mode', mode: 'list' },
    { type: 'product', id: 'demo-puer', origin: 'catalog' }, { type: 'back-from-product' })
  assert.equal(state.catalog.locationId, 'puer-island')
  assert.equal(state.catalog.mode, 'list')
  assert.equal(state.catalog.sort, 'price')
  const result = sortCatalog(filterCatalog(products, { ...state.catalog, scope: catalogLocations.find((l) => l.id === state.catalog.locationId) }), state.catalog.sort)
  assert.deepEqual(result.map((p) => p.id), ['demo-puer'])
  assert.equal(navigationReducer(state, { type: 'clear-filters' }).catalog.locationId, 'puer-island')
  assert.equal(navigationReducer(state, { type: 'clear-location' }).catalog.query, 'пуэр')
})

test('список без локации доступен сразу; полный сброс очищает контекст, сохраняя режим списка', () => {
  const plain = journey({ type: 'catalog-mode', mode: 'list' })
  assert.equal(plain.catalog.locationId, null)
  const filtered = journey({ type: 'location', id: 'green-gardens' }, { type: 'query', query: 'чай' },
    { type: 'toggle-category', id: 'green' }, { type: 'sort', sort: 'name' })
  const cleared = navigationReducer(filtered, { type: 'reset-catalog' })
  assert.deepEqual(cleared.catalog, { mode: 'list', locationId: null, query: '', categoryIds: [], sort: 'recommended' })
  assert.deepEqual(createNavigation().catalog, { ...cleared.catalog, mode: 'map' })
})

test('новый выбор на карте открывает другой регион и сохраняет поиск/сортировку', () => {
  const state = journey({ type: 'location', id: 'treasury' }, { type: 'query', query: 'чай' },
    { type: 'sort', sort: 'price' }, { type: 'catalog-mode', mode: 'map' }, { type: 'location', id: 'green-gardens' })
  assert.equal(state.catalog.mode, 'list')
  assert.equal(state.catalog.locationId, 'green-gardens')
  assert.equal(state.catalog.query, 'чай')
  assert.equal(state.catalog.sort, 'price')
})
