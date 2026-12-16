import { useEffect, useRef, type Dispatch } from 'react'
import type { CartItem } from '../domain/catalog'
import { orderCatalogCategories } from '../config/catalog-categories'
import { catalogLocations } from '../config/catalog-locations'
import { mockCatalog } from '../data/catalog'
import { filterCatalog, sortCatalog, type CatalogSort } from '../domain/catalog-query'
import { useCatalogViewport } from './useCatalogViewport'
import { MapPreview } from './MapPreview'
import type { CatalogView } from './navigation'
import type { ShopAction } from './shop-state'
import { CategoryStrip } from './CategoryStrip'
import { CatalogProduct } from './CatalogProduct'
import { Icon } from './ui'

const products = mockCatalog.getProducts()
const categories = mockCatalog.getCategories()
const shortNames: Record<string, string> = { green: 'Зелёный', red: 'Красный', white: 'Белый', herbal: 'Травяной', black: 'Чёрный', yellow: 'Жёлтый' }

const chips = orderCatalogCategories(categories).map((category) => ({ ...category, name: shortNames[category.id] ?? category.name }))

export function Catalog({ view, dispatch, onOpenProduct, cart, variantIds }: {
  view: CatalogView
  dispatch: Dispatch<ShopAction>
  onOpenProduct: (id: string) => void
  cart: readonly CartItem[]
  variantIds: Readonly<Record<string, string | undefined>>
}) {
  const location = catalogLocations.find((item) => item.id === view.locationId)
  const showMap = view.mode === 'map'
  const results = sortCatalog(filterCatalog(products, { query: view.query, categoryIds: view.categoryIds, scope: location }), view.sort)
  useCatalogViewport()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (!showMap) heading.current?.focus({ preventScroll: true }) }, [showMap])
  const scroll = useRef<HTMLDivElement>(null)
  function resetScroll() { scroll.current?.scrollTo({ top: 0 }) }
  const filtered = location || view.query || view.categoryIds.length || view.sort !== 'recommended'

  return <div className="catalog-workspace">
    <div className="catalog-mode" role="group" aria-label="Вид каталога">
      <button aria-pressed={showMap} onClick={() => dispatch({ type: 'catalog-mode', mode: 'map' })}><Icon name="map" />Карта</button>
      <button aria-pressed={!showMap} onClick={() => dispatch({ type: 'catalog-mode', mode: 'list' })}><Icon name="catalog" />Каталог</button>
    </div>
    {showMap ? <MapPreview selectedId={view.locationId} onSelect={(id) => dispatch(id ? { type: 'location', id } : { type: 'clear-location' })} /> : <section className="catalog-list" aria-labelledby="catalog-results-title">
      <div className="catalog-list-scroll" ref={scroll}>
        <div className="catalog-search-row">
          <label className="catalog-search"><span className="sr-only">Поиск по названию</span><Icon name="search" />
            <input type="search" value={view.query} onChange={(event) => { dispatch({ type: 'query', query: event.target.value }); resetScroll() }} placeholder="Найти чай, посуду…" />
          </label>
        </div>
        <CategoryStrip categories={chips} selectedIds={view.categoryIds} unfiltered={!filtered}
          onAll={() => { dispatch({ type: 'reset-catalog' }); resetScroll() }}
          onToggle={(id) => { dispatch({ type: 'toggle-category', id }); resetScroll() }} />
        <div className="catalog-list-heading">
          <h2 ref={heading} tabIndex={-1} id="catalog-results-title">{location?.label ?? (view.categoryIds.length ? 'Товары по категориям' : view.query ? 'Результаты поиска' : 'Все товары')}</h2>
          <label className="catalog-sort"><span className="sr-only">Сортировка</span><span aria-hidden="true">{{ recommended: 'По умолчанию', name: 'По названию', price: 'Цена ↑', available: 'В наличии' }[view.sort]} <span>⌄</span></span><select aria-label="Сортировка" value={view.sort} onChange={(event) => { dispatch({ type: 'sort', sort: event.target.value as CatalogSort }); resetScroll() }}>
            <option value="recommended">Рекомендуемые</option><option value="name">По названию</option><option value="price">Цена: сначала дешевле</option><option value="available">В наличии сначала</option>
          </select></label>
          <span role="status">Найдено: {results.length}</span>
        </div>
        {view.categoryIds.length > 0 && <p className="catalog-selected-categories">Выбрано: {chips.filter((category) => view.categoryIds.includes(category.id)).map((category) => category.name).join(', ')}</p>}
        <div className="catalog-context">
          {location && <button className="active-location" aria-label={`Снять фильтр локации: ${location.label}`} onClick={() => { dispatch({ type: 'clear-location' }); resetScroll() }}>{location.label}<span aria-hidden="true">×</span></button>}
        </div>
        <p className="catalog-demo-prices">Демо · цены примерные в BYN, заказы не создаются.</p>
        {!results.length && <div className="card empty-state"><span className="empty-mark"><Icon name="leaf" /></span><h3>{view.query || view.categoryIds.length ? 'Ничего не найдено' : 'В этой локации пока нет товаров'}</h3><p>Выберите другую категорию или нажмите «Все», чтобы сбросить фильтры.</p></div>}
        <div className="catalog-products">
          {results.map((product) => <CatalogProduct key={product.id} product={product} cart={cart} products={products} selectedVariantId={variantIds[product.id]} onVariant={(variantId) => dispatch({ type: 'catalog-variant', productId: product.id, variantId })} onOpen={() => onOpenProduct(product.id)} onQuantity={(variantId, delta) => dispatch({ type: 'catalog-quantity', productId: product.id, variantId, delta })} />)}
        </div>
      </div>
    </section>}
  </div>
}
