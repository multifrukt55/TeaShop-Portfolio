import test from 'node:test'
import assert from 'node:assert/strict'
import { categoryBinding, existingUnit, saveLabel, selectMeasurementUnit, selectProductCategory } from '../src/app/admin-product-editor.ts'
import { checkLocalPhoto, movePhoto } from '../src/app/admin-product-photos.ts'
import { editorCategories } from '../src/config/product-editor.ts'
import { catalogLocations } from '../src/config/catalog-locations.ts'
import type { CatalogPage, ProductInput } from '../src/domain/admin-catalog.ts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const taxonomy = (n: number) => ({ id: id(n), name: 'Произвольное имя', revision: 1, status: 'published' as const, displayOrder: 0, categoryIds: [] })
const data: CatalogPage = { products: [], total: 0, categories: [taxonomy(1), taxonomy(2), taxonomy(3)], locations: [taxonomy(4), taxonomy(5), taxonomy(6)],
  editor: { version: 1, categoryBindings: [{ categoryId: id(1), catalogKey: 'oolong', locationId: id(4) }, { categoryId: id(2), catalogKey: 'teaware', locationId: id(5) }, { categoryId: id(3), catalogKey: 'other', locationId: id(6) }] } }
const product: ProductInput = { id: id(7), revision: 9, status: 'published', displayOrder: 42, name: 'Старый товар', description: '', categoryIds: [id(1)], locationIds: [id(4)],
  variants: [{ id: id(8), name: 'Прежняя упаковка', unit: 'g', amount: 357, priceMinor: 1250, available: false, displayOrder: 3 }] }

test('категория и локация связаны по явному ключу и UUID, названия не используются', () => {
  const next = selectProductCategory(data, product, id(3))
  assert.deepEqual(next.categoryIds, [id(3)]); assert.deepEqual(next.locationIds, [id(6)])
  assert.deepEqual(next.variants, product.variants); assert.equal(next.revision, 9); assert.equal(next.displayOrder, 42)
  assert.equal(categoryBinding(data, id(3))?.unit, null)
  assert.equal(categoryBinding({ ...data, editor: undefined }, id(1)), null)
})
test('неизвестные/неоднозначные привязки и отсутствующие локации не угадываются', () => {
  assert.throws(() => selectProductCategory(data, product, id(99)), /не готова/)
  assert.equal(categoryBinding({ ...data, locations: [] }, id(1)), null)
  assert.equal(categoryBinding({ ...data, editor: { version: 1, categoryBindings: [data.editor!.categoryBindings[0], data.editor!.categoryBindings[0]] } }, id(1)), null)
})
test('смена чая на посуду и единиц Другое не конвертирует размеры и цены', () => {
  const before = structuredClone(product)
  assert.deepEqual(selectProductCategory(data, product, id(2)).variants, product.variants)
  assert.equal(selectProductCategory(data, product, id(2)).measurementUnit, 'g')
  const changed = selectMeasurementUnit(product, 'pcs')
  assert.equal(changed.variants.length, 1); assert.equal(changed.variants[0].amount, 1); assert.equal(changed.variants[0].priceMinor, 0)
  for (const field of ['name','description','categoryIds','locationIds','revision'] as const) assert.deepEqual(changed[field], product[field])
  assert.deepEqual(product, before)
  assert.equal(categoryBinding(data, id(2))?.unit, 'pcs')
  assert.deepEqual(selectMeasurementUnit({ ...product, measurementUnit: 'pcs' }, 'g').variants, [])
})
test('saved empty grams draft → pieces → Other preserves current measurement and variants', () => {
  const empty = { ...product, status: 'draft' as const, categoryIds: [], locationIds: [], variants: [], measurementUnit: 'g' as const }
  let current: ProductInput = selectMeasurementUnit(empty, 'pcs')
  const variant = { ...product.variants[0], unit: 'pcs' as const, amount: 2, priceMinor: 2345 }
  current = { ...current, variants: [variant] }; current = selectProductCategory(data, current, id(3))
  assert.equal(existingUnit(current), 'pcs'); assert.equal(current.measurementUnit, 'pcs'); assert.deepEqual(current.variants, [variant])
  const grams = selectMeasurementUnit(current, 'g'); assert.equal(grams.measurementUnit, 'g'); assert.deepEqual(grams.variants, [])
  assert.deepEqual(current.variants, [variant]); assert.equal(current.measurementUnit, 'pcs')
})
test('старые множественные категории и смешанные единицы не изменяются при чтении', () => {
  const legacy = { ...product, categoryIds: [id(1), id(3)], variants: [...product.variants, { ...product.variants[0], id: id(9), unit: 'pcs' as const }] }
  const before = structuredClone(legacy)
  assert.equal(existingUnit(legacy), null); assert.deepEqual(legacy, before)
  assert.deepEqual(selectProductCategory(data, legacy, id(3)).variants, before.variants)
})
test('одна конфигурация задаёт все 10 локаций; красный/чёрный вместе, Другое — обычная категория', () => {
  assert.equal(catalogLocations.length, 10)
  assert.deepEqual(catalogLocations.find(row => row.id === 'red-mountains')?.categoryIds, ['red', 'black'])
  assert.deepEqual(catalogLocations.find(row => row.id === 'treasury')?.categoryIds, ['other'])
  assert.equal(editorCategories.find(row => row.key === 'teaware')?.unit, 'pcs')
  assert.ok(editorCategories.filter(row => !['other', 'teaware'].includes(row.key)).every(row => row.unit === 'g'))
})
test('обычное сохранение опубликованного/архива не обозначается как перевод в черновик', () => {
  assert.equal(saveLabel('draft'), 'Сохранить в архив')
  assert.equal(saveLabel('published'), 'Сохранить изменения'); assert.equal(saveLabel('archived'), 'Сохранить в архив')
})
test('любое фото, включая первое, перемещается в любую позицию; главное определяется индексом', () => {
  const photos = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
  const next = movePhoto(photos, 'a', 3)
  assert.deepEqual(next.map(row => row.id), ['b', 'c', 'd', 'a'])
  assert.deepEqual(movePhoto(next, 'd', 0).map(row => row.id), ['d', 'b', 'c', 'a'])
  assert.deepEqual(next.filter(row => row.id !== 'b').map(row => row.id), ['c', 'd', 'a'])
  assert.deepEqual(photos.map(row => row.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(movePhoto(photos, 'absent', 0), photos); assert.deepEqual(movePhoto(photos, 'a', 4), photos)
})
test('локальное превью ограничивает количество, размер и форматы; SVG/HEIC не принимаются', () => {
  assert.doesNotThrow(() => checkLocalPhoto({ size: 1024, type: 'image/jpeg' }, 9))
  assert.throws(() => checkLocalPhoto({ size: 1, type: 'image/jpeg' }, 10), /10 фотографий/)
  for (const type of ['image/svg+xml', 'image/heic', 'text/html']) assert.throws(() => checkLocalPhoto({ size: 1, type }, 0), /JPEG/)
  for (const size of [0, 10 * 1024 * 1024 + 1]) assert.throws(() => checkLocalPhoto({ size, type: 'image/png' }, 0), /10 МиБ/)
})
