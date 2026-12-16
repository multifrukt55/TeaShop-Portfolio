import type { CartItem, Product } from '../domain/catalog'
import { addToCart, canBuyVariant, cartTotals, changeQuantity, initialSelection, lineTotal, updateCartQuantity } from '../domain/cart.ts'
import { createCheckoutDraft, demoCartSummary, validateCheckout, type CheckoutDraft } from '../domain/demo-checkout.ts'
import { createNavigation, navigationReducer, type NavigationAction, type NavigationState } from './navigation.ts'
import { catalogVariantId, changeCatalogQuantity } from '../domain/catalog-purchase.ts'

export interface ShopState {
  navigation: NavigationState
  cart: CartItem[]
  catalogVariantIds: Record<string, string | undefined>
  selection: { variantId: string | null; quantity: number } | null
  notice: string
  clearCartRequested: boolean
  checkout: { draft: CheckoutDraft; attempted: boolean; reviewedSignature: string | null }
}
export type ShopAction = NavigationAction
  | { type: 'catalog-quantity'; productId: string; variantId: string; delta: -1 | 1 }
  | { type: 'catalog-variant'; productId: string; variantId: string }
  | { type: 'select-variant'; id: string }
  | { type: 'quantity'; delta: -1 | 1 }
  | { type: 'add-to-cart' }
  | { type: 'cart-quantity'; productId: string; variantId: string; delta: -1 | 1 }
  | { type: 'cart-remove'; productId: string; variantId: string }
  | { type: 'cart-clear-request' }
  | { type: 'cart-clear-cancel' }
  | { type: 'cart-clear-confirm' }
  | { type: 'start-checkout' }
  | { type: 'checkout-method'; method: CheckoutDraft['method'] }
  | { type: 'checkout-field'; field: 'city' | 'address' | 'comment'; value: string }
  | { type: 'review-checkout' }
  | { type: 'edit-checkout' }
  | { type: 'finish-demo' }

export function createShopState(): ShopState {
  return { navigation: createNavigation(), cart: [], catalogVariantIds: {}, selection: null, notice: '', clearCartRequested: false, checkout: { draft: createCheckoutDraft(), attempted: false, reviewedSignature: null } }
}

export function createShopReducer(products: readonly Product[]) {
  const reduceAction = (state: ShopState, action: ShopAction): ShopState => {
    const product = products.find((item) => item.id === state.navigation.product?.id)
    const variant = product?.variants.find((item) => item.id === state.selection?.variantId)
    switch (action.type) {
      case 'catalog-variant': {
        if (state.navigation.page !== 'catalog') return state
        const target = products.find((item) => item.id === action.productId && item.published)
        const nextVariant = target?.variants.find((item) => item.id === action.variantId)
        const inCart = state.cart.some((item) => item.productId === action.productId && item.variantId === action.variantId && item.quantity > 0)
        if (!target || !nextVariant || (!canBuyVariant(target, nextVariant) && !inCart)) return state
        return { ...state, catalogVariantIds: { ...state.catalogVariantIds, [target.id]: nextVariant.id } }
      }
      case 'catalog-quantity': {
        if (state.navigation.page !== 'catalog') return state
        const target = products.find((item) => item.id === action.productId)
        if (!target) return state
        const cart = changeCatalogQuantity(state.cart, products, target, action.variantId, action.delta)
        return cart ? { ...state, cart, catalogVariantIds: { ...state.catalogVariantIds, [target.id]: action.variantId }, notice: '' } : state
      }
      case 'product': {
        const nextProduct = products.find((item) => item.id === action.id && item.published)
        if (!nextProduct) return state
        const selection = initialSelection(nextProduct)
        if (action.origin === 'catalog' && nextProduct.variants.filter((variant) => canBuyVariant(nextProduct, variant)).length > 1) {
          selection.variantId = catalogVariantId(nextProduct, state.catalogVariantIds[nextProduct.id]) ?? null
        }
        return { ...state, navigation: navigationReducer(state.navigation, action), selection, notice: '' }
      }
      case 'select-variant': {
        const nextVariant = product?.variants.find((item) => item.id === action.id)
        if (state.navigation.page !== 'product' || !product || !nextVariant || !canBuyVariant(product, nextVariant) || !state.selection) return state
        const quantity = lineTotal(nextVariant.priceMinor, state.selection.quantity) !== null ? state.selection.quantity : 1
        return { ...state, selection: { variantId: nextVariant.id, quantity },
          catalogVariantIds: state.navigation.product?.origin === 'catalog' ? { ...state.catalogVariantIds, [product.id]: nextVariant.id } : state.catalogVariantIds, notice: '' }
      }
      case 'quantity': {
        if (state.navigation.page !== 'product' || !variant || !state.selection) return state
        return { ...state, selection: { ...state.selection, quantity: changeQuantity(state.selection.quantity, action.delta, variant.priceMinor) }, notice: '' }
      }
      case 'add-to-cart': {
        if (state.navigation.page !== 'product' || !product || !variant || !state.selection) return { ...state, notice: 'Добавление недоступно: выберите доступный вариант.' }
        const cart = addToCart(state.cart, products, { productId: product.id, variantId: variant.id, quantity: state.selection.quantity })
        if (!cart) return { ...state, notice: 'Не удалось добавить товар: проверьте наличие, количество и стоимость.' }
        return { ...state, cart, notice: `Добавлено: ${product.name}, ${variant.name} × ${state.selection.quantity}. В корзине единиц: ${cartTotals(cart, products)!.quantity}.` }
      }
      case 'cart-quantity': {
        if (state.navigation.page !== 'cart') return state
        const cart = updateCartQuantity(state.cart, products, action, action.delta)
        return cart ? { ...state, cart, notice: 'Количество обновлено.' } : { ...state, notice: 'Изменение недоступно: проверьте наличие, количество и стоимость.' }
      }
      case 'cart-remove': {
        if (state.navigation.page !== 'cart') return state
        const cart = state.cart.filter((item) => item.productId !== action.productId || item.variantId !== action.variantId)
        return { ...state, cart, clearCartRequested: false, notice: 'Позиция удалена.' }
      }
      case 'cart-clear-request': return state.navigation.page === 'cart' && state.cart.length
        ? { ...state, clearCartRequested: true } : state
      case 'cart-clear-cancel': return { ...state, clearCartRequested: false }
      case 'cart-clear-confirm': return state.navigation.page === 'cart' && state.clearCartRequested
        ? { ...state, cart: [], clearCartRequested: false, notice: 'Корзина очищена.' } : state
      case 'start-checkout': {
        if (!demoCartSummary(state.cart, products)) return { ...state, notice: 'Оформление недоступно: корзина пуста или содержит некорректные/недоступные позиции.' }
        return { ...state, navigation: { ...state.navigation, page: 'checkout' }, clearCartRequested: false,
          checkout: { ...state.checkout, attempted: false, reviewedSignature: null }, notice: '' }
      }
      case 'checkout-method': {
        if (state.navigation.page !== 'checkout') return state
        return { ...state, checkout: { ...state.checkout, draft: { ...state.checkout.draft, method: action.method }, reviewedSignature: null }, notice: '' }
      }
      case 'checkout-field': {
        if (state.navigation.page !== 'checkout') return state
        return { ...state, checkout: { ...state.checkout, draft: { ...state.checkout.draft, [action.field]: action.value }, reviewedSignature: null }, notice: '' }
      }
      case 'review-checkout': {
        if (state.navigation.page !== 'checkout') return state
        const summary = demoCartSummary(state.cart, products)
        const checkout = { ...state.checkout, attempted: true, reviewedSignature: null }
        if (!summary) return { ...state, checkout, notice: 'Корзина пуста или содержит недоступные позиции. Вернитесь в корзину и проверьте её.' }
        if (Object.keys(validateCheckout(checkout.draft)).length) return { ...state, checkout, notice: 'Проверьте поля формы.' }
        return { ...state, navigation: { ...state.navigation, page: 'checkout-review' },
          checkout: { ...checkout, reviewedSignature: summary.signature }, notice: '' }
      }
      case 'edit-checkout': return { ...state, navigation: { ...state.navigation, page: 'checkout' },
        checkout: { ...state.checkout, reviewedSignature: null, attempted: false }, notice: '' }
      case 'finish-demo': {
        if (state.navigation.page !== 'checkout-review') return state
        const summary = demoCartSummary(state.cart, products)
        if (!summary || summary.signature !== state.checkout.reviewedSignature || Object.keys(validateCheckout(state.checkout.draft)).length) {
          return { ...state, navigation: { ...state.navigation, page: 'checkout' },
            checkout: { ...state.checkout, reviewedSignature: null, attempted: true }, notice: 'Данные изменились. Повторно проверьте актуальную корзину и форму.' }
        }
        return { ...state, navigation: { ...state.navigation, page: 'demo-complete' }, notice: '' }
      }
      default: return { ...state, navigation: navigationReducer(state.navigation, action), notice: '', clearCartRequested: false }
    }
  }
  return (state: ShopState, action: ShopAction): ShopState => {
    const next = reduceAction(state, action)
    // Даже изменение с последующим возвратом прежнего состава требует нового предпросмотра.
    return next.cart !== state.cart ? { ...next, checkout: { ...next.checkout, reviewedSignature: null } } : next
  }
}
