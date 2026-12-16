import test from 'node:test'
import assert from 'node:assert/strict'
import { mockCatalog } from '../src/data/catalog.ts'
import { catalogLocations } from '../src/config/catalog-locations.ts'
import { filterCatalog } from '../src/domain/catalog-query.ts'
import { catalogVariantId } from '../src/domain/catalog-purchase.ts'
import { addToCart, cartTotals } from '../src/domain/cart.ts'
import { storeConfig } from '../src/config/store.ts'

const products = mockCatalog.getProducts()
const published = products.filter((p) => p.published)

test('новые чайные категории участвуют в случайном выборе, посуда исключена', () => {
  const teaPool = published.filter((p) => p.categoryIds.some((id) => storeConfig.randomProductCategoryIds.includes(id)))
  assert.equal(teaPool.length, 27)
  assert.ok(teaPool.some((p) => p.id === 'demo-dianhong'))
  assert.ok(teaPool.every((p) => !p.categoryIds.includes('teaware')))
})

test('каждая чайная категория содержит минимум три разных товара; посуда и десять локаций доступны', () => {
  assert.equal(published.length, 30)
  assert.equal(new Set(products.map((p) => p.id)).size, products.length)
  const variants = products.flatMap((p) => p.variants)
  assert.equal(new Set(variants.map((v) => v.id)).size, variants.length)
  for (const category of mockCatalog.getCategories().filter(row => row.id !== 'other')) {
    const result = filterCatalog(products, { query: '', categoryIds: [category.id] })
    assert.ok(result.length >= 3, category.id)
    assert.equal(new Set(result.map((p) => p.name)).size, result.length)
  }
  assert.equal(catalogLocations.length, 10)
  assert.equal(filterCatalog(products, { query: '', categoryIds: ['other'] }).length, 0)
  for (const scope of catalogLocations.filter(row => row.id !== 'treasury')) assert.ok(filterCatalog(products, { query: '', categoryIds: [], scope }).length > 0, scope.id)
})

test('чаи имеют три веса с разными безопасными ценами, посуда — штуки; несколько доступных требуют выбора', () => {
  for (const product of published) {
    if (product.categoryIds.includes('teaware')) {
      assert.deepEqual(product.variants.map((v) => v.name), ['1 шт.'])
    } else {
      assert.deepEqual(product.variants.map((v) => v.name), ['50 г', '100 г', '500 г'])
      assert.equal(new Set(product.variants.map((v) => v.priceMinor)).size, 3)
      assert.equal(catalogVariantId(product), undefined)
    }
    assert.ok(product.variants.every((v) => Number.isSafeInteger(v.priceMinor) && v.priceMinor > 0))
  }
})

test('все фасовки сохраняют независимые количества и суммы, недоступный вес не добавляется', () => {
  const green = products.find((p) => p.id === 'demo-green')!
  let cart = addToCart([], products, {productId: green.id, variantId: 'green-50', quantity: 2})!
  cart = addToCart(cart, products, {productId: green.id, variantId: 'green-100', quantity: 1})!
  cart = addToCart(cart, products, {productId: green.id, variantId: 'green-500', quantity: 1})!
  assert.deepEqual(cart.map((line) => [line.variantId, line.quantity]), [['green-50', 2], ['green-100', 1], ['green-500', 1]])
  assert.deepEqual(cartTotals(cart, products), { quantity: 4, totalMinor: 42500 })
  const gaba = products.find((p) => p.id === 'demo-gaba')!
  assert.equal(addToCart(cart, products, {productId: gaba.id, variantId: 'gaba-100', quantity: 1}), null)
})

test('OR и поиск не дублируют Габба на пересечении категорий; источник отдаёт независимую копию', () => {
  const selected = ['gaba', 'oolong', 'black', 'green']
  const result = filterCatalog(products, { query: 'габба', categoryIds: selected })
  assert.equal(result.length, 3)
  assert.equal(new Set(result.map((p) => p.id)).size, 3)
  const copy = mockCatalog.getProducts()
  copy[0].variants[0].available = false
  assert.equal(mockCatalog.getProducts()[0].variants[0].available, true)
})
