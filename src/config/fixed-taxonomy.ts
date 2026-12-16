import { initialTaxonomy } from './initial-taxonomy.ts'
import { editorCategories } from './product-editor.ts'

/** Data plan only. Never substitute these records for a backend response. */
export const fixedTaxonomy = initialTaxonomy.map((row, index) => ({
  ...row,
  id: `a7032026-1103-5000-8000-${String(index + 1).padStart(12, '0')}`,
  locationId: `b7032026-1103-5000-8000-${String(index + 1).padStart(12, '0')}`,
  locationName: editorCategories.find(definition => definition.mapKey === row.mapKey)!.location,
}))
