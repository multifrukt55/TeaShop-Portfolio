export type Theme = 'light' | 'dark'
type TelegramEvent = 'themeChanged' | 'viewportChanged' | 'safeAreaChanged' | 'contentSafeAreaChanged'
interface Insets { top: number; bottom: number; left: number; right: number }
export interface TelegramWebApp {
  initData: string
  platform?: string
  colorScheme: Theme
  viewportStableHeight?: number
  safeAreaInset?: Partial<Insets>
  contentSafeAreaInset?: Partial<Insets>
  ready(): void
  expand?(): void
  hideKeyboard?(): void
  isVersionAtLeast?(version: string): boolean
  onEvent(event: TelegramEvent, listener: () => void): void
  offEvent(event: TelegramEvent, listener: () => void): void
}

declare global {
  interface Window { Telegram?: { WebApp?: TelegramWebApp } }
}

type LayoutStyle = Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>
const sides = ['top', 'bottom', 'left', 'right'] as const

/** SDK/платформа определяют только среду интерфейса. Данные пользователя не читаются и не подтверждаются. */
export function createTelegramAdapter(readSdk: () => TelegramWebApp | undefined) {
  function getWebApp() {
    const app = readSdk()
    // В keyboard/inline launches initData может быть пустой; обычный браузер имеет platform=unknown.
    return app && (app.initData || (app.platform && app.platform !== 'unknown')) ? app : undefined
  }
  return {
    isAvailable: () => Boolean(getWebApp()),
    getTheme: (): Theme | undefined => getWebApp()?.colorScheme,
    subscribeTheme(listener: () => void): () => void {
      const app = getWebApp()
      app?.onEvent('themeChanged', listener)
      return () => app?.offEvent('themeChanged', listener)
    },
    mount(style: LayoutStyle): () => void {
      const app = getWebApp()
      if (!app) return () => {}
      const events: TelegramEvent[] = ['viewportChanged']
      if (app.isVersionAtLeast?.('8.0')) events.push('safeAreaChanged', 'contentSafeAreaChanged')
      const properties = ['--app-viewport-height', ...sides.flatMap((side) => [`--telegram-safe-${side}`, `--telegram-content-${side}`])]
      const update = () => {
        const height = app.viewportStableHeight
        if (typeof height === 'number' && Number.isFinite(height) && height > 0) style.setProperty('--app-viewport-height', `${height}px`)
        else style.removeProperty('--app-viewport-height')
        for (const side of sides) {
          for (const [prefix, insets] of [['safe', app.safeAreaInset], ['content', app.contentSafeAreaInset]] as const) {
            const value = insets?.[side]
            style.setProperty(`--telegram-${prefix}-${side}`, `${typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0}px`)
          }
        }
      }
      events.forEach((event) => app.onEvent(event, update))
      update()
      app.expand?.()
      return () => {
        events.forEach((event) => app.offEvent(event, update))
        properties.forEach((property) => style.removeProperty(property))
      }
    },
  }
}

export const telegramAdapter = createTelegramAdapter(() => typeof window === 'undefined' ? undefined : window.Telegram?.WebApp)
// initData никогда не используется для прав доступа и не передаётся/логируется этим адаптером.
