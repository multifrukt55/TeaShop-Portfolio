/** Передача initData только серверному probe/login. Не роль/авторизация на клиенте. */
export function telegramLoginData(): string | null {
  const value = typeof window === 'undefined' ? undefined : window.Telegram?.WebApp?.initData
  return typeof value === 'string' && value.length > 0 ? value : null
}
