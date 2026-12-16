import test from 'node:test'
import assert from 'node:assert/strict'
import { addVariant, confirmVariantRemoval, matchingVariant, parseVariantSize, quickAmounts, resizeVariant, sortedVariants, variantLabel, variantsForSave } from '../src/app/admin-variant-editor.ts'
import { validateCommand, type VariantInput, type ProductInput } from '../src/domain/admin-catalog.ts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const old: VariantInput = { id: id(1), name: 'Старая упаковка чая', amount: 50, unit: 'g', priceMinor: 1250, available: false, displayOrder: 17 }

test('пять быстрых размеров: несколько фасовок и повторные нажатия без дубликатов/смены ID', () => {
  assert.deepEqual(quickAmounts, [25, 50, 100, 250, 500])
  let variants: VariantInput[] = []
  for (const amount of [500, 25, 100, 50, 250]) variants = addVariant(variants, { unit: 'g', amount }, id(amount))
  assert.deepEqual(variants.map(v => v.amount), [25, 50, 100, 250, 500])
  const unchanged = addVariant(variants, parseVariantSize('050,000', 'g'), id(999))
  assert.equal(unchanged, variants)
  assert.equal(matchingVariant(variants, { unit: 'g', amount: 50 })?.id, id(50))
})

test('своя фасовка: граммы с точкой/запятой и целые штуки, единица формируется автоматически', () => {
  for (const raw of ['12,125', '12.125']) assert.deepEqual(parseVariantSize(raw, 'g'), { amount: 12.125, unit: 'g' })
  assert.equal(variantLabel(parseVariantSize('12,125', 'g')), '12,125 г')
  assert.equal(variantLabel(parseVariantSize('2', 'pcs')), '2 шт.')
  assert.deepEqual(parseVariantSize('999999999.999', 'g'), { amount: 999999999.999, unit: 'g' })
  for (const value of ['', '0', '-1', '1e3', '50 г', '1.0001', '1000000000', '1,2,3']) assert.throws(() => parseVariantSize(value, 'g'))
  assert.throws(() => parseVariantSize('1,5', 'pcs'), /целое/)
})

test('переключение г/шт не округляет дробь и не создаёт совпадающую фасовку', () => {
  assert.throws(() => parseVariantSize('50,5', 'pcs'), /целое/)
  const variants = [old, { ...old, id: id(2), unit: 'pcs' as const, name: '50 шт.' }]
  assert.throws(() => resizeVariant(variants, old.id, parseVariantSize('50', 'pcs')), /уже добавлена/)
  assert.deepEqual(variants[0], old)
  const changed = resizeVariant(variants, old.id, parseVariantSize('2', 'pcs')).find(v => v.id === old.id)!
  assert.equal(changed.name, '2 шт.')
  assert.equal(changed.priceMinor, 1250)
  assert.equal(changed.available, false)
})

test('изменение размера сохраняет идентичность и цену; неизменённое старое имя не теряется', () => {
  const unchanged = resizeVariant([old], old.id, parseVariantSize('50.000', 'g'))[0]
  assert.deepEqual(unchanged, old)
  const changed = resizeVariant([old], old.id, parseVariantSize('75', 'g'))[0]
  assert.deepEqual(changed, { ...old, amount: 75, name: '75 г' })
  assert.deepEqual(old, { id: id(1), name: 'Старая упаковка чая', amount: 50, unit: 'g', priceMinor: 1250, available: false, displayOrder: 17 })
})

test('удаление защищает сохранённую фасовку и любой заполненный ввод цены, включая ноль', () => {
  assert.equal(confirmVariantRemoval(false, ''), false)
  assert.equal(confirmVariantRemoval(false, '   '), false)
  for (const price of ['0', '0,00', '12,50', 'ошибочный ввод']) assert.equal(confirmVariantRemoval(false, price), true)
  assert.equal(confirmVariantRemoval(true, ''), true)
})

test('сортировка граммов/штук не меняет источник; отдельные цены BYN и скрытые API-поля совместимы', () => {
  const variants = [{ ...old, id: id(3), unit: 'pcs' as const, amount: 1 }, { ...old, id: id(2), amount: 100 }, old]
  const snapshot = structuredClone(variants)
  assert.deepEqual(sortedVariants(variants).map(v => v.id), [old.id, id(2), id(3)])
  assert.deepEqual(variants, snapshot)
  const saved = variantsForSave(variants, { [old.id]: '13,25', [id(2)]: '23.75', [id(3)]: '0' })
  assert.deepEqual(saved.map(v => v.priceMinor), [1325, 2375, 0])
  assert.deepEqual(saved.map(v => v.displayOrder), [0, 1, 2])
  assert.equal(saved[0].name, old.name)
  assert.equal(saved[0].available, false)
  const product: ProductInput = { id: id(90), revision: 3, name: 'Старый товар', status: 'draft', displayOrder: 42,
    description: 'Описание', categoryIds: [], locationIds: [], variants: saved }
  assert.deepEqual(validateCommand('products', { requestId: id(99), entity: product }).entity, product)
  for (const bad of ['', '-1', '1,234', '1e2']) assert.throws(() => variantsForSave([old], { [old.id]: bad }))
})

test('не больше 50 фасовок; повтор существующей разрешён даже при полном наборе', () => {
  const variants = Array.from({ length: 50 }, (_, i) => ({ ...old, id: id(i + 1), amount: i + 1 }))
  assert.throws(() => addVariant(variants, { unit: 'g', amount: 51 }, id(100)), /до 50/)
  assert.equal(addVariant(variants, { unit: 'g', amount: 1 }, id(100)), variants)
})
