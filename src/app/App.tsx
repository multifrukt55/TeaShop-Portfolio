import { preloadProfileAccess } from './admin-profile-access'
import { useEffect, useReducer, useRef, useState } from 'react'
import { storeConfig } from '../config/store'
import { mockCatalog } from '../data/catalog'
import { telegramAdapter } from '../platform/telegram/adapter'
import { usePlatformTheme } from '../shared/theme'
import { pickRandomProduct } from '../domain/random-product'
import type { Product } from '../domain/catalog'
import { Home } from './Home'
import { Catalog } from './Catalog'
import type { Tab } from './navigation'
import { createShopReducer, createShopState } from './shop-state'
import { inspectCart } from '../domain/cart'
import { Cart } from './Cart'
import { DemoCheckout } from './DemoCheckout'
import { ProductDetails } from './ProductDetails'
import { Icon } from './ui'
import { AdminAccess } from './AdminAccess'

const tabs = [
  { id: 'home', label: 'Главная' },
  { id: 'catalog', label: 'Каталог' },
  { id: 'cart', label: 'Корзина' },
  { id: 'profile', label: 'Профиль' },
] as const
const products = mockCatalog.getProducts()
const randomProducts = products.filter((product) => product.categoryIds.some((id) => storeConfig.randomProductCategoryIds.includes(id)))
const availableCount = randomProducts.filter((product) => product.published && product.variants.some((variant) => variant.available)).length

const shopReducer = createShopReducer(products)
const isAdminPath = () => /^\/admin\/?$/.test(window.location.pathname)

export function App() {
  const [shop, dispatch] = useReducer(shopReducer, undefined, createShopState)
  const { navigation, cart, selection, notice } = shop
  const cartCount = inspectCart(cart, products).quantity
  const { page, catalog } = navigation
  const previewProduct = products.find((product) => product.id === navigation.product?.id && product.published)
  const [selectedProduct, setSelectedProduct] = useState<Product>()
  const heading = useRef<HTMLHeadingElement>(null)
  const adminDirty = useRef(false), adminSaving = useRef(false)
  const [inAdmin, setInAdmin] = useState(isAdminPath)
  const theme = usePlatformTheme()
  const inTelegram = telegramAdapter.isAvailable()
  const inCheckout = page === 'checkout' || page === 'checkout-review' || page === 'demo-complete'
  const activeTab = inCheckout ? 'cart' : page === 'orders' ? 'profile' : page === 'product' ? navigation.product?.origin ?? 'home' : page
  const title = page === 'checkout' ? 'Оформление · демо' : page === 'checkout-review' ? 'Проверка заказа · демо' : page === 'demo-complete' ? 'Демонстрация завершена' : page === 'orders' ? 'Мои заказы' : page === 'product' ? 'Карточка товара' : tabs.find((tab) => tab.id === page)!.label

  useEffect(() => telegramAdapter.mount(document.documentElement.style), [])
  useEffect(() => window.TeaShopStartup.mounted(), [])
  useEffect(() => {
    const syncPath = () => {
      if (adminSaving.current && !isAdminPath()) { window.history.pushState(null, '', '/admin'); return }
      if (adminDirty.current && !isAdminPath() && !window.confirm('Есть несохранённые изменения. Вернуться в магазин?')) {
        window.history.pushState(null, '', '/admin'); return
      }
      setInAdmin(isAdminPath())
    }
    const beforeUnload = (event: BeforeUnloadEvent) => { if (adminDirty.current) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('popstate', syncPath)
    return () => { window.removeEventListener('popstate', syncPath); window.removeEventListener('beforeunload', beforeUnload) }
  }, [])

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo({ top: 0 })
  }, [page, inAdmin])

  function openAdmin() {
    window.history.pushState(null, '', '/admin')
    setInAdmin(true)
  }

  function returnToShop() {
    if (adminSaving.current) return
    if (adminDirty.current && !window.confirm('Есть несохранённые изменения. Вернуться в магазин?')) return
    window.history.pushState(null, '', '/')
    setInAdmin(false)
    navigate('profile')
  }

  function navigate(next: Tab | 'orders') {
    dispatch({ type: 'navigate', page: next })
    window.scrollTo({ top: 0 })
  }

  if (inAdmin) {
    return <div className="app" data-theme={theme} data-page="admin"><main className="admin-shell"><a href="/" onClick={(event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault(); returnToShop()
    }}>← В магазин</a><h1 ref={heading} tabIndex={-1}>TeaShop · Управление</h1><AdminAccess key="admin" standalone onBusyChange={(value) => { adminSaving.current = value }} onDirtyChange={(value) => { adminDirty.current = value }} /></main></div>
  }

  return (
    <div className="app" data-theme={theme} data-page={page} data-catalog={page === 'catalog' || undefined} data-catalog-mode={page === 'catalog' ? catalog.mode : undefined} data-checkout={inCheckout || undefined}>
      <div className="shell">
        <header className={`header${page === 'catalog' && catalog.mode === 'list' ? ' catalog-art-header' : ''}`}>
          <div className="store-identity">
            <span className="store-mark"><Icon name="leaf" /></span>
            <div>
              <p className="store-name">{page === 'product' || page === 'cart' || page === 'catalog' && catalog.mode === 'list' ? 'TeaShop' : storeConfig.name}</p>
              {page === 'catalog' && catalog.mode === 'list' && <p className="catalog-tagline">Китайский чай</p>}
              <p className="muted">{inTelegram ? 'Telegram Mini App' : 'Браузерный деморежим'}</p>
            </div>
          </div>

        </header>
        {page === 'product' || page === 'cart'
          ? <aside className="commerce-demo">Демо · цены примерные в BYN. Реальные заказы не создаются.</aside>
          : <aside className="demo-note"><span className="badge">Демо</span><span>Товары демонстрационные, цены примерные в BYN. Реальные заказы не создаются.</span></aside>}
        <main id="main-content">
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {page === 'home' && (
            <Home product={selectedProduct} availableCount={availableCount} onCatalog={() => navigate('catalog')}
              onPick={() => setSelectedProduct(pickRandomProduct(randomProducts, selectedProduct?.id))}
              onOpenProduct={() => {
                if (selectedProduct) {
                  dispatch({ type: 'product', id: selectedProduct.id, origin: 'home' })
                  window.scrollTo({ top: 0 })
                }
              }} />
          )}
          {page === 'catalog' && <Catalog view={catalog} dispatch={dispatch} cart={cart} variantIds={shop.catalogVariantIds} onOpenProduct={(id) => {
            dispatch({ type: 'product', id, origin: 'catalog' })
            window.scrollTo({ top: 0 })
          }} />}
          {page === 'product' && previewProduct && (
            <ProductDetails product={previewProduct} selection={selection} notice={notice} dispatch={dispatch} backLabel={navigation.product?.origin === 'cart' ? 'Вернуться в корзину' : navigation.product?.origin === 'catalog' ? 'Вернуться в каталог' : 'Вернуться на Главную'} onBack={() => {
              dispatch({ type: 'back-from-product' })
              window.scrollTo({ top: 0 })
            }} />
          )}
          {page === 'cart' && (
            <Cart shop={shop} products={products} dispatch={dispatch} onCatalog={() => navigate('catalog')} onOpenProduct={(id) => {
              dispatch({ type: 'product', id, origin: 'cart' })
              window.scrollTo({ top: 0 })
            }} />
          )}
          {inCheckout && <DemoCheckout shop={shop} products={products} dispatch={dispatch} onCart={() => navigate('cart')} />}
          {page === 'profile' && (
            <section className="card profile-card">
              <span className="profile-avatar"><Icon name="profile" /></span>
              <span className="eyebrow">Ваш чайный уголок</span>
              <h2>Профиль покупателя</h2>
              <p className="muted">Профиль покупателя пока демонстрационный.</p>
              <button className="profile-orders" onClick={() => navigate('orders')}><span>Мои заказы</span><Icon name="arrow" /></button>
              <p className="helper">История появится после подключения реальных заказов.</p>
              <AdminAccess key="profile" onOpen={openAdmin} />
            </section>
          )}
          {page === 'orders' && (
            <section className="card empty-state">
              <span className="empty-mark"><Icon name="cart" /></span>
              <h2>История заказов пока недоступна</h2>
              <p>Заказы не создаются и не загружаются. Здесь появятся ваши заказы после подключения серверной части.</p>
              <button onClick={() => navigate('profile')}>Вернуться в профиль</button>
            </section>
          )}
        </main>
        <nav className="bottom-nav" aria-label="Основная навигация">
          {tabs.map((tab) => (
            <button key={tab.id} aria-current={activeTab === tab.id ? 'page' : undefined} onClick={() => { if (tab.id === 'profile') preloadProfileAccess(); navigate(tab.id) }}>
              <span className="nav-icon"><Icon name={tab.id} />{tab.id === 'cart' && cart.length > 0 && <span className="cart-count" aria-label={`Единиц в корзине: ${cartCount ?? 'неизвестно'}`}>{cartCount === null ? '?' : cartCount > 99 ? '99+' : cartCount}</span>}</span>
              <span>{tab.label}</span>
            </button>
          ))}
        </nav>
      </div>
    </div>
  )
}
