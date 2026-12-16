import type { CatalogPage } from '../domain/admin-catalog.ts'
import { editorCategories } from './product-editor.ts'

// Operator plan only. Never used as fallback data in the product editor.
export const initialTaxonomy = editorCategories.filter(row => row.key !== 'black').map((row, displayOrder) => ({
  catalogKey: row.key, name: row.key === 'red' ? 'Красный и чёрный чай' : row.label, mapKey: row.mapKey, displayOrder,
}))
export function planInitialTaxonomy(page: CatalogPage) {
  if (page.editor?.version !== 1 || page.media?.version !== 1) throw Error('TAXONOMY_CONTRACT_REQUIRED')
  const keys = page.categories.map(row => row.catalogKey)
  if (keys.some(key => !key) || new Set(keys).size !== keys.length) throw Error('TAXONOMY_REVIEW_REQUIRED')
  const mapKeys = page.locations.map(row => row.mapKey)
  if (mapKeys.some(key => !key || !initialTaxonomy.some(row => row.mapKey === key)) || new Set(mapKeys).size !== mapKeys.length) throw Error('TAXONOMY_LOCATION_REVIEW_REQUIRED')
  for (const category of page.categories) {
    const matches = page.editor.categoryBindings.filter(row => row.categoryId === category.id)
    const definition = editorCategories.find(row => row.key === category.catalogKey)
    if (!definition || matches.length !== 1 || matches[0].catalogKey !== category.catalogKey || !page.locations.some(row => row.id === matches[0].locationId && row.mapKey === definition.mapKey)) throw Error('TAXONOMY_BINDING_REVIEW_REQUIRED')
  }
  // Existing names/status/IDs are preserved. Missing categories create canonical locations server-side.
  const missing = initialTaxonomy.filter(row => !keys.includes(row.catalogKey))
  // categories/save would promote an existing draft/archived canonical location.
  // Stop rather than silently changing an owner's existing publication decision.
  if (missing.some(row => page.locations.some(location => location.mapKey === row.mapKey && location.status !== 'published'))) throw Error('TAXONOMY_LOCATION_PUBLICATION_REVIEW_REQUIRED')
  return missing
}
