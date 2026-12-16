import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Category } from '../domain/catalog'
import { Icon } from './ui'

export function CategoryStrip({ categories, selectedIds, unfiltered, onToggle, onAll }: {
  categories: readonly Category[]; selectedIds: readonly string[]; unfiltered: boolean
  onToggle: (id: string) => void; onAll: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const previous = useRef<readonly string[]>([])
  const selection = useRef(selectedIds)
  const previousWidth = useRef(0)
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false })
  const measure = useCallback(() => {
    const area = viewport.current, row = root.current, items = content.current
    if (!area || !row || !items) return
    const overflow = items.getBoundingClientRect().width > row.clientWidth + 1
    // Старое смещение не должно переживать переход к строке без overflow.
    const max = Math.max(0, area.scrollWidth - area.clientWidth)
    const clamped = overflow ? Math.max(0, Math.min(area.scrollLeft, max)) : 0
    if (Math.abs(area.scrollLeft - clamped) > .5) area.scrollLeft = clamped
    if (previousWidth.current !== area.clientWidth) {
      previousWidth.current = area.clientWidth
      const selected = selection.current.at(-1)
      const button = Array.from(items.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.dataset.categoryId === selected)
      if (overflow && button) reveal(area, button)
    }
    // Сравниваем с полной шириной строки, чтобы стрелки сами не создавали overflow.
    const next = { overflow,
      left: area.scrollLeft > 1, right: area.scrollLeft < area.scrollWidth - area.clientWidth - 1 }
    setEdges((old) => old.overflow === next.overflow && old.left === next.left && old.right === next.right ? old : next)
  }, [])
  useLayoutEffect(() => {
    const area = viewport.current!, row = root.current!, items = content.current!
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row); observer.observe(area); observer.observe(items)
    area.addEventListener('scroll', measure, { passive: true })
    return () => { observer.disconnect(); area.removeEventListener('scroll', measure) }
  }, [measure])

  useLayoutEffect(() => {
    const added = selectedIds.filter((id) => !previous.current.includes(id)).at(-1)
    previous.current = selectedIds
    selection.current = selectedIds
    const button = Array.from(content.current!.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.dataset.categoryId === added)
    if (added && button) reveal(viewport.current!, button)
    measure()
  }, [selectedIds, measure])
  useLayoutEffect(() => {
    if (unfiltered) viewport.current!.scrollLeft = 0
  }, [unfiltered])

  function move(direction: -1 | 1) {
    const area = viewport.current!
    area.scrollBy({ left: direction * Math.max(160, area.clientWidth * .75),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(content.current!.querySelectorAll('button'))
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowRight' ? 1 : -1)))
    buttons[next].focus({ preventScroll: true }); reveal(viewport.current!, buttons[next])
  }
  return <div ref={root} className="category-strip" data-overflow={edges.overflow || undefined}>
    {edges.overflow && <button className="category-arrow" aria-label="Категории влево" aria-controls="catalog-category-scroll" disabled={!edges.left} onClick={() => move(-1)}><Icon name="arrow-left" /></button>}
    <div className="category-viewport" data-left={edges.left || undefined} data-right={edges.right || undefined}>
      <div ref={viewport} className="catalog-categories" id="catalog-category-scroll" role="group" aria-label="Категории товаров" onKeyDown={keyboard}>
        <div ref={content} className="category-items">
          <button aria-pressed={unfiltered} onClick={onAll}><Icon name="leaf" />Все</button>
          {categories.map((category) => <button key={category.id} data-category-id={category.id} aria-pressed={selectedIds.includes(category.id)} onClick={() => onToggle(category.id)}>{category.name}</button>)}
        </div>
      </div>
    </div>
    {edges.overflow && <button className="category-arrow" aria-label="Категории вправо" aria-controls="catalog-category-scroll" disabled={!edges.right} onClick={() => move(1)}><Icon name="arrow" /></button>}
  </div>
}

function reveal(area: HTMLDivElement, button: HTMLButtonElement) {
  const box = button.getBoundingClientRect(), bounds = area.getBoundingClientRect()
  const left = box.left < bounds.left + 4 ? box.left - bounds.left - 4
    : box.right > bounds.right - 4 ? box.right - bounds.right + 4 : 0
  if (left) area.scrollBy({ left, behavior: 'instant' })
}
