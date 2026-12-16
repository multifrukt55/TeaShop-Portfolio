import type { PublicationStatus, Unit } from './admin.ts'

export interface VariantInput { id: string; name: string; unit: Unit; amount: number; priceMinor: number; available: boolean; displayOrder: number }
export interface TaxonomyInput { id: string; revision: number; name: string; status: PublicationStatus; displayOrder: number; categoryIds: string[]; catalogKey?: string | null; mapKey?: string | null }
export interface ProductPhoto { id: string; displayUrl: string }
export interface ProductInput extends Omit<TaxonomyInput, 'categoryIds'> { description: string; categoryIds: string[]; locationIds: string[]; variants: VariantInput[]; images?: ProductPhoto[]; imageIds?: string[]; measurementUnit?: Unit | null; measurementUnitExplicit?: boolean }
/** Будущий read-контракт. Старый сервер не возвращает editor; UI не угадывает UUID по названиям. */
export interface CatalogEditorContract { version: 1; categoryBindings: { categoryId: string; catalogKey: string; locationId: string }[] }
export interface CatalogPage { products: ProductInput[]; total: number; categories: TaxonomyInput[]; locations: TaxonomyInput[]; editor?: CatalogEditorContract; media?: { version: 1 }; drafts?: { version: 1 }; productUnits?: { version: 1 }; list?: { version: 1; groups: { locationId: string; total: number }[] } }
export type CatalogKind = 'products' | 'categories' | 'locations'
export interface CatalogCommand { requestId: string; entity: ProductInput | TaxonomyInput }
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const publicationLabels: Record<PublicationStatus, string> = { draft: 'Архив', published: 'Опубликовано', archived: 'Архив' }
export class CatalogValidationError extends Error {}
function invalid(message: string): never { throw new CatalogValidationError(message) }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Некорректные данные.')
  return value as Record<string, unknown>
}
function id(value: unknown): string { return typeof value === 'string' && uuidPattern.test(value) ? value.toLowerCase() : invalid('Некорректный идентификатор.') }
function text(value: unknown, max: number, required = true): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) return invalid(`Заполните текст (до ${max} символов).`)
  return value.trim()
}
function integer(value: unknown, max = 2147483647): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : invalid('Укажите целое неотрицательное число.')
}
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 50) return invalid('Можно выбрать не более 50 связей.')
  const result = value.map(id)
  if (new Set(result).size !== result.length) return invalid('Связи не должны повторяться.')
  return result
}
export function parseByn(value: string): number {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d{1,14}(\.\d{1,2})?$/.test(normalized)) return invalid('Цена BYN: рубли и до двух знаков копеек, например 12,50.')
  const [rubles, kopecks = ''] = normalized.split('.')
  const amount = BigInt(rubles) * 100n + BigInt(kopecks.padEnd(2, '0'))
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) return invalid('Цена слишком велика.')
  return Number(amount)
}
export function formatByn(minor: number): string { return `${Math.floor(minor / 100)},${String(minor % 100).padStart(2, '0')}` }
export function validateCommand(kind: CatalogKind, value: unknown): CatalogCommand {
  const command = record(value), source = record(command.entity)
  const base: TaxonomyInput = { id: id(source.id), revision: integer(source.revision), name: text(source.name, kind === 'products' ? 200 : 100),
    status: source.status === 'draft' || source.status === 'published' || source.status === 'archived' ? source.status : invalid('Выберите статус.'),
    displayOrder: integer(source.displayOrder), categoryIds: kind === 'categories' ? [] : ids(source.categoryIds) }
  let entity: ProductInput | TaxonomyInput = base
  if (kind === 'categories' && source.catalogKey != null) {
    if (typeof source.catalogKey !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(source.catalogKey)) return invalid('Выберите раздел магазина.')
    base.catalogKey = source.catalogKey as string
  }
  if (kind === 'products') {
    if (!Array.isArray(source.variants) || source.variants.length > 50) return invalid('Допустимо до 50 фасовок.')
    const variants = source.variants.map((value): VariantInput => {
      const v = record(value)
      if (v.unit !== 'g' && v.unit !== 'pcs') return invalid('Выберите граммы или штуки.')
      // numeric(12,3): максимум 9 цифр до запятой, до трёх после неё.
      if (typeof v.amount !== 'number' || !Number.isFinite(v.amount) || v.amount <= 0 || v.amount >= 1e9 || !/^\d{1,9}(?:\.\d{1,3})?$/.test(String(v.amount)) || (v.unit === 'pcs' && !Number.isInteger(v.amount))) return invalid('Фасовка: положительный вес до 3 знаков или целое число штук.')
      if (typeof v.available !== 'boolean') return invalid('Укажите наличие фасовки.')
      return { id: id(v.id), name: text(v.name, 100), unit: v.unit, amount: v.amount, priceMinor: integer(v.priceMinor, Number.MAX_SAFE_INTEGER), available: v.available, displayOrder: integer(v.displayOrder) }
    })
    if (new Set(variants.map(v => v.id)).size !== variants.length || new Set(variants.map(v => `${v.unit}:${v.amount}`)).size !== variants.length) return invalid('Фасовки не должны повторяться.')
    if (base.status === 'published' && !base.categoryIds.length) return invalid('Для публикации выберите категорию.')
    if (base.status === 'published' && !variants.some(v => v.available)) return invalid('Для публикации добавьте фасовку с ценой и отметьте её наличие.')
    entity = { ...base, description: text(source.description, 10000, false), locationIds: ids(source.locationIds), variants }
    if (source.imageIds !== undefined) {
      entity.imageIds = ids(source.imageIds)
      if (entity.imageIds.length > 10) return invalid('Допустимо до 10 фотографий.')
    }
    if (source.measurementUnitExplicit !== undefined) {
      if (typeof source.measurementUnitExplicit !== 'boolean') return invalid('Некорректный выбор единицы.')
      entity.measurementUnitExplicit = source.measurementUnitExplicit
    }
    if (source.measurementUnit != null) {
      if (source.measurementUnit !== 'g' && source.measurementUnit !== 'pcs') return invalid('Выберите граммы или штуки.')
      entity.measurementUnit = source.measurementUnit
    }
  }
  return { requestId: id(command.requestId), entity }
}
