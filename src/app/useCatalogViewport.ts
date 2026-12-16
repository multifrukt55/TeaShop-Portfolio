import { useEffect } from 'react'

// Только геометрия видимой области и клавиатуры; никаких жестов/состояний панели.
export function useCatalogViewport() {
  useEffect(() => {
    const viewport = window.visualViewport
    const style = document.documentElement.style
    const update = () => {
      style.setProperty('--catalog-visible-height', `${viewport?.height ?? window.innerHeight}px`)
      style.setProperty('--catalog-viewport-offset', `${viewport?.offsetTop ?? 0}px`)
    }
    update()
    viewport?.addEventListener('resize', update)
    viewport?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      viewport?.removeEventListener('resize', update)
      viewport?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      style.removeProperty('--catalog-visible-height')
      style.removeProperty('--catalog-viewport-offset')
    }
  }, [])
}
