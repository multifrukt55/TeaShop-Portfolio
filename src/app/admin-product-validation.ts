import { parseByn, type ProductInput } from '../domain/admin-catalog.ts'
import type { PublicationStatus } from '../domain/admin.ts'
import { parseVariantSize, matchingVariant } from './admin-variant-editor.ts'
export type FieldIssues = Record<string, string>
export const weightKey = (id: string) => `weight-${id}`
export const priceKey = (id: string) => `price-${id}`
export function productIssues(product: ProductInput, prices: Record<string,string>, weights: Record<string,string>, status: PublicationStatus): FieldIssues {
  const issues: FieldIssues = {}
  if (!product.name.trim()) issues.name = 'Укажите название'
  for (const row of product.variants) {
    if (row.unit === 'g') {
      const raw = weights[row.id] ?? String(row.amount)
      if (!raw.trim()) issues[weightKey(row.id)] = 'Укажите вес'
      else if (/^0+(?:[.,]0*)?$/.test(raw.trim())) issues[weightKey(row.id)] = 'Вес должен быть больше нуля'
      else try {
        const size = parseVariantSize(raw, 'g')
        if (matchingVariant(product.variants, size, row.id)) issues[weightKey(row.id)] = 'Такой вес уже есть. Укажите другой'
      } catch { issues[weightKey(row.id)] = 'Введите положительный вес: до 3 знаков после запятой' }
    }
    try { parseByn(prices[row.id] ?? '') } catch { issues[priceKey(row.id)] = 'Укажите цену BYN: до 2 знаков после запятой' }
  }
  if (status === 'published') {
    if (!product.categoryIds.length) issues.category = 'Для публикации выберите категорию'
    if (!product.variants.some(row => row.available)) issues.availability = 'Для публикации нужна фасовка с ценой и наличием'
  }
  return issues
}
