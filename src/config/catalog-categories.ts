import type { Category } from '../domain/catalog'

// Порядок на витрине: новые неизвестные категории остаются после заданных.
export const catalogCategoryOrder = ['puer', 'oolong', 'gaba', 'green', 'red', 'black', 'white', 'yellow', 'herbal', 'teaware', 'other'] as const

export function orderCatalogCategories(categories: readonly Category[]): Category[] {
  const rank = new Map<string, number>(catalogCategoryOrder.map((id, index) => [id, index]))
  return [...categories].sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size))
}
