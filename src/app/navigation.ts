import type { CatalogSort } from '../domain/catalog-query'

export type Tab = 'home' | 'catalog' | 'cart' | 'profile'
export type Page = Tab | 'orders' | 'product' | 'checkout' | 'checkout-review' | 'demo-complete'
export type CatalogMode = 'map' | 'list'
export interface CatalogView {
  mode: CatalogMode
  locationId: string | null
  query: string
  categoryIds: string[]
  sort: CatalogSort
}
export interface NavigationState {
  page: Page
  catalog: CatalogView
  product: { id: string; origin: 'home' | 'catalog' | 'cart' } | null
}
export type NavigationAction =
  | { type: 'navigate'; page: Tab | 'orders' }
  | { type: 'catalog-mode'; mode: CatalogMode }
  | { type: 'location'; id: string }
  | { type: 'clear-location' }
  | { type: 'reset-catalog' }
  | { type: 'query'; query: string }
  | { type: 'toggle-category'; id: string }
  | { type: 'clear-filters' }
  | { type: 'sort'; sort: CatalogSort }
  | { type: 'product'; id: string; origin: 'home' | 'catalog' | 'cart' }
  | { type: 'back-from-product' }

export function createNavigation(): NavigationState {
  return { page: 'home', catalog: { mode: 'map', locationId: null, query: '', categoryIds: [], sort: 'recommended' }, product: null }
}

// Состояние живёт в App: смена вкладки не сбрасывает каталог, новый запуск создаёт его заново.
export function navigationReducer(state: NavigationState, action: NavigationAction): NavigationState {
  switch (action.type) {
    case 'navigate': return { ...state, page: action.page }
    case 'catalog-mode': return { ...state, catalog: { ...state.catalog, mode: action.mode } }
    case 'location': return { ...state, catalog: { ...state.catalog, locationId: action.id, mode: 'list' } }
    case 'clear-location': return { ...state, catalog: { ...state.catalog, locationId: null } }
    case 'query': return { ...state, catalog: { ...state.catalog, query: action.query } }
    case 'toggle-category': return { ...state, catalog: { ...state.catalog, categoryIds: state.catalog.categoryIds.includes(action.id)
      ? state.catalog.categoryIds.filter((id) => id !== action.id) : [...state.catalog.categoryIds, action.id], locationId: null } }
    case 'sort': return { ...state, catalog: { ...state.catalog, sort: action.sort } }
    case 'reset-catalog': return { ...state, catalog: { ...state.catalog, locationId: null, query: '', categoryIds: [], sort: 'recommended' } }
    case 'clear-filters': return { ...state, catalog: { ...state.catalog, query: '', categoryIds: [] } }
    case 'product': return { ...state, page: 'product', product: { id: action.id, origin: action.origin } }
    case 'back-from-product': return { ...state, page: state.product?.origin ?? 'home', product: null }
  }
}
