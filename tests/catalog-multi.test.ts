import test from 'node:test'
import assert from 'node:assert/strict'
import { createNavigation, navigationReducer, type NavigationAction } from '../src/app/navigation.ts'
import { filterCatalog, sortCatalog } from '../src/domain/catalog-query.ts'
import { legacyCatalogFixture as mockCatalog } from './fixtures/catalog.ts'
import { catalogLocations } from '../src/config/catalog-locations.ts'

const products = mockCatalog.getProducts()
const journey = (...actions: NavigationAction[]) => actions.reduce(navigationReducer, createNavigation())

test('категории переключаются независимо, без изменения предыдущего состояния', () => {
  const first = journey({ type: 'toggle-category', id: 'puer' })
  const next = navigationReducer(first, { type: 'toggle-category', id: 'oolong' })
  const three = navigationReducer(next, { type: 'toggle-category', id: 'gaba' })
  const removed = navigationReducer(three, { type: 'toggle-category', id: 'gaba' })
  assert.deepEqual(first.catalog.categoryIds, ['puer'])
  assert.deepEqual(next.catalog.categoryIds, ['puer', 'oolong'])
  assert.deepEqual(three.catalog.categoryIds, ['puer', 'oolong', 'gaba'])
  assert.deepEqual(removed.catalog.categoryIds, ['puer', 'oolong'])
})

test('OR категорий не дублирует товар на пересечении; поиск работает через AND', () => {
  const query = { query: '', categoryIds: ['oolong', 'gaba'] }
  assert.deepEqual(filterCatalog(products, query).map((p) => p.id), ['demo-oolong', 'demo-gaba'])
  assert.deepEqual(filterCatalog(products, { ...query, categoryIds: [...query.categoryIds, 'puer'] }).map((p) => p.id), ['demo-oolong', 'demo-puer', 'demo-gaba'])
  assert.deepEqual(filterCatalog(products, { ...query, query: ' ГАББА ' }).map((p) => p.id), ['demo-gaba'])
  assert.equal(filterCatalog(products, { ...query, query: 'пуэр' }).length, 0)
  assert.equal(filterCatalog(products, { query: '', categoryIds: [] }).length, 7)
})

test('сортировка применяется к уникальной выборке, не меняя категории', () => {
  const state = journey({ type: 'toggle-category', id: 'oolong' }, { type: 'toggle-category', id: 'gaba' },
    { type: 'toggle-category', id: 'puer' }, { type: 'sort', sort: 'name' })
  const result = sortCatalog(filterCatalog(products, state.catalog), state.catalog.sort)
  assert.deepEqual(result.map((p) => p.id), ['demo-gaba', 'demo-puer', 'demo-oolong'])
  assert.equal(new Set(result.map((p) => p.id)).size, result.length)
  assert.deepEqual(state.catalog.categoryIds, ['oolong', 'gaba', 'puer'])
})

test('новое переключение после региона снимает регион и сохраняет остальные выбранные категории', () => {
  const state = journey({ type: 'toggle-category', id: 'puer' }, { type: 'location', id: 'oolong-valley' },
    { type: 'query', query: 'чай' }, { type: 'sort', sort: 'price' }, { type: 'toggle-category', id: 'oolong' })
  assert.equal(state.catalog.locationId, null)
  assert.deepEqual(state.catalog.categoryIds, ['puer', 'oolong'])
  assert.equal(state.catalog.query, 'чай')
  assert.equal(state.catalog.sort, 'price')
})

test('возврат из товара и вкладок сохраняет набор; Все полностью очищает контекст', () => {
  const state = journey({ type: 'navigate', page: 'catalog' }, { type: 'catalog-mode', mode: 'list' },
    { type: 'toggle-category', id: 'puer' }, { type: 'toggle-category', id: 'gaba' },
    { type: 'product', id: 'demo-gaba', origin: 'catalog' }, { type: 'back-from-product' },
    { type: 'navigate', page: 'profile' }, { type: 'navigate', page: 'catalog' })
  assert.deepEqual(state.catalog.categoryIds, ['puer', 'gaba'])
  const scoped = navigationReducer(state, { type: 'location', id: 'puer-island' })
  const location = catalogLocations.find((l) => l.id === scoped.catalog.locationId)
  assert.deepEqual(filterCatalog(products, { ...scoped.catalog, scope: location }).map((p) => p.id), ['demo-puer'])
  const searched = navigationReducer(navigationReducer(scoped, { type: 'query', query: 'пуэр' }), { type: 'sort', sort: 'name' })
  const cleared = navigationReducer(searched, { type: 'reset-catalog' })
  assert.deepEqual(cleared.catalog, { mode: 'list', locationId: null, query: '', categoryIds: [], sort: 'recommended' })
  assert.equal(filterCatalog(products, cleared.catalog).length, 7)
  assert.deepEqual(createNavigation().catalog.categoryIds, [])
  assert.equal(createNavigation().catalog.mode, 'map')
  assert.deepEqual(state.catalog.categoryIds, ['puer', 'gaba'])
})
