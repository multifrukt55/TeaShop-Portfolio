import { editorCategories } from '../config/product-editor.ts'
import { CatalogValidationError, uuidPattern, type CatalogPage, type ProductInput } from '../domain/admin-catalog.ts'
import type { Unit, PublicationStatus } from '../domain/admin.ts'

export function categoryBinding(data: CatalogPage, categoryId: string) {
  if (data.editor?.version !== 1) return null
  const bindings = data.editor.categoryBindings.filter(row => row.categoryId === categoryId)
  if (bindings.length !== 1) return null
  const binding = bindings[0], definition = editorCategories.find(row => row.key === binding.catalogKey)
  if (!definition || !uuidPattern.test(binding.categoryId) || !uuidPattern.test(binding.locationId)
    || !data.categories.some(row => row.id === categoryId) || !data.locations.some(row => row.id === binding.locationId)) return null
  return { ...binding, ...definition }
}

export function existingUnit(product: ProductInput): Unit | null {
  if (product.measurementUnit) return product.measurementUnit
  const units = new Set(product.variants.map(row => row.unit))
  return units.size === 1 ? product.variants[0].unit : null
}

export function selectProductCategory(data: CatalogPage, product: ProductInput, categoryId: string): ProductInput {
  const binding = categoryBinding(data, categoryId)
  if (!binding) throw new CatalogValidationError('Эта категория пока не готова. Выберите настроенную категорию.')
  const explicit = product.measurementUnitExplicit ?? (product.revision > 0 && existingUnit(product) !== null)
  const measurementUnit = existingUnit(product) ?? 'g'
  return { ...product, categoryIds: [categoryId], locationIds: [binding.locationId], measurementUnit, measurementUnitExplicit: explicit }
}

/** Explicit unit changes discard only the unsaved variants; persistence retires old IDs. */
export function selectMeasurementUnit(product: ProductInput, unit: Unit): ProductInput {
  if (existingUnit(product) === unit) return { ...product, measurementUnit: unit, measurementUnitExplicit: true }
  return { ...product, measurementUnit: unit, measurementUnitExplicit: true, variants: unit === 'g' ? [] : [{ id: crypto.randomUUID(), name: '1 шт.', unit: 'pcs', amount: 1, priceMinor: 0, available: true, displayOrder: 0 }] }
}

export function saveLabel(status: PublicationStatus) { return status === 'published' ? 'Сохранить изменения' : 'Сохранить в архив' }
