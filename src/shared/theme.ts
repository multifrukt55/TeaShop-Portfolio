import { useSyncExternalStore } from 'react'
import { telegramAdapter, type Theme } from '../platform/telegram/adapter'

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')

// Снимок читается синхронно при рендере: Telegram приоритетен, браузер следует устройству.
function getTheme(): Theme {
  return telegramAdapter.getTheme() ?? (systemTheme.matches ? 'dark' : 'light')
}

function subscribe(listener: () => void) {
  const unsubscribeTelegram = telegramAdapter.subscribeTheme(listener)
  systemTheme.addEventListener('change', listener)
  return () => {
    unsubscribeTelegram()
    systemTheme.removeEventListener('change', listener)
  }
}

export function usePlatformTheme() {
  return useSyncExternalStore(subscribe, getTheme)
}
