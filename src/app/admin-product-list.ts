import type { CatalogPage, ProductInput } from '../domain/admin-catalog.ts'
import { formatByn } from '../domain/admin-catalog.ts'

export function productPrices(product: ProductInput) {
  return product.variants.map(row => `${row.amount} ${row.unit === 'g' ? 'г' : 'шт.'} — ${formatByn(row.priceMinor)} BYN`).join(' · ')
}
export function missingProductData(product: ProductInput) {
  const parts = [!product.images?.length && 'фото', !product.variants.length && 'цены'].filter(Boolean)
  return parts.length ? `Нет ${parts.join(' и ')}` : ''
}
export function productGroups(page: CatalogPage, preferredLocation = '') {
  const names = new Map(page.locations.map(row => [row.id, row.name]))
  const grouped = new Map<string, ProductInput[]>()
  for (const product of page.products) {
    // Use the selected location when linked. Otherwise use the first actual map location.
    const locations = product.categoryIds.length ? product.locationIds.filter(id => names.has(id)) : []
    const id = locations.includes(preferredLocation) ? preferredLocation : locations[0] ?? ''
    const group = grouped.get(id)
    if (group) group.push(product)
    else grouped.set(id, [product])
  }
  return [...grouped].map(([id, products]) => ({ id, name: names.get(id) ?? 'Без категории или локации', products, total: page.list?.groups.find(row => row.locationId === id)?.total ?? products.length }))
}
export function thumbnailUrl(id: string) { return `/api/admin/images/${id}/display?size=thumb` }

export function thumbnailSource(src: string) { return /^\/api\/admin\/images\/[0-9a-f-]+\/display$/i.test(src) ? `${src}?size=thumb` : src }
