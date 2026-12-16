import { editorCategories } from './product-editor.ts'

export interface CatalogLocation {
  id: string
  label: string
  categoryIds?: readonly string[]
  productIds?: readonly string[]
}

// Конфигурация первого магазина; предварительные названия, не сущности торгового ядра.
export const catalogLocations: readonly CatalogLocation[] = [...new Set(editorCategories.map(row => row.mapKey))].map(id => ({
  id, label: editorCategories.find(row => row.mapKey === id)!.location,
  categoryIds: editorCategories.filter(row => row.mapKey === id).map(row => row.key),
}))
