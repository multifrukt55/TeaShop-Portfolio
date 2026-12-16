import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import './app/styles.css'

export function renderApp() {
  createRoot(document.getElementById('root')!, {
    onUncaughtError: () => window.TeaShopStartup.reactFailed(),
  }).render(
    <StrictMode><App /></StrictMode>,
  )
}
