import { CatalogValidationError, parseByn, type VariantInput } from '../domain/admin-catalog.ts'
import type { Unit } from '../domain/admin.ts'

export const quickAmounts = [25, 50, 100, 250, 500] as const
export type VariantSize = Pick<VariantInput, 'amount' | 'unit'>
export function variantLabel(size: VariantSize): string {
  return `${String(size.amount).replace('.', ',')} ${size.unit === 'g' ? 'г' : 'шт.'}`
}
export function parseVariantSize(value: string, unit: Unit): VariantSize {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(normalized) || Number(normalized) <= 0 || Number(normalized) >= 1e9
    || (unit === 'pcs' && !Number.isInteger(Number(normalized)))) {
    throw new CatalogValidationError(unit === 'g' ? 'Введите вес больше нуля, до 3 знаков после запятой.' : 'Укажите целое число штук больше нуля.')
  }
  return { amount: Number(normalized), unit }
}
export function matchingVariant(variants: readonly VariantInput[], size: VariantSize, exceptId?: string) {
  return variants.find(v => v.id !== exceptId && v.unit === size.unit && v.amount === size.amount)
}
/** Представление не меняет загруженные записи или их ID/имена/порядок. */
export function sortedVariants(variants: readonly VariantInput[]): VariantInput[] {
  return [...variants].sort((a, b) => Number(a.unit === 'pcs') - Number(b.unit === 'pcs') || a.amount - b.amount)
}
export function addVariant(variants: VariantInput[], size: VariantSize, id: string): VariantInput[] {
  if (matchingVariant(variants, size)) return variants
  if (variants.length >= 50) throw new CatalogValidationError('Допустимо до 50 фасовок.')
  return sortedVariants([...variants, { id, ...size, name: variantLabel(size), priceMinor: 0, available: true, displayOrder: 0 }])
}
export function resizeVariant(variants: VariantInput[], id: string, size: VariantSize): VariantInput[] {
  if (matchingVariant(variants, size, id)) throw new CatalogValidationError('Такая фасовка уже добавлена.')
  return sortedVariants(variants.map(v => v.id === id
    ? { ...v, ...size, name: v.unit === size.unit && v.amount === size.amount ? v.name : variantLabel(size) } : v))
}
export function confirmVariantRemoval(persisted: boolean, price: string): boolean {
  return persisted || price.trim().length > 0
}
export function variantsForSave(variants: VariantInput[], prices: Record<string, string>): VariantInput[] {
  for (const v of variants) {
    parseVariantSize(String(v.amount), v.unit)
    if (matchingVariant(variants, v, v.id)) throw new CatalogValidationError('Такой вес уже есть. Укажите другой.')
  }
  return sortedVariants(variants).map((v, displayOrder) => ({ ...v, displayOrder, priceMinor: parseByn(prices[v.id] ?? '') }))
}
