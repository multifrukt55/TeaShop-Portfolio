import type { Product } from './catalog'

interface CatalogQuery {
  query: string
  categoryIds: readonly string[]
  scope?: { categoryIds?: readonly string[]; productIds?: readonly string[] }
}

export function filterCatalog(products: readonly Product[], { query, categoryIds, scope }: CatalogQuery): Product[] {
  const normalized = query.trim().toLocaleLowerCase('ru-RU')
  return products.filter((product) => product.published
    && product.name.toLocaleLowerCase('ru-RU').includes(normalized)
    && (!categoryIds.length || categoryIds.some((id) => product.categoryIds.includes(id)))
    && (!scope || scope.productIds?.includes(product.id)
      || scope.categoryIds?.some((id) => product.categoryIds.includes(id))))
}

export type CatalogSort = 'recommended' | 'name' | 'price' | 'available'

// Та же цена «от», что в строке каталога: сначала доступные варианты.
export function catalogPrice(product: Product): number | null {
  const available = product.variants.filter((variant) => variant.available)
  const variants = available.length ? available : product.variants
  return variants.length ? Math.min(...variants.map((variant) => variant.priceMinor)) : null
}

export function sortCatalog(products: readonly Product[], sort: CatalogSort): Product[] {
  // В mock рекомендуемые — исходный редакционный порядок, статистики популярности нет.
  const result = [...products]
  if (sort === 'name') result.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  if (sort === 'price') result.sort((a, b) => (catalogPrice(a) ?? Infinity) - (catalogPrice(b) ?? Infinity))
  if (sort === 'available') result.sort((a, b) => Number(b.variants.some((v) => v.available)) - Number(a.variants.some((v) => v.available)))
  return result
}
