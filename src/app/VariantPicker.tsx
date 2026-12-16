import { useLayoutEffect, useRef, useState } from 'react'
import type { Product, ProductVariant } from '../domain/catalog'

/** Общий выбор ProductVariant; количество и корзина остаются у вызывающего экрана. */
export function VariantPicker({ product, selectedId, onChange, canSelect, name, maxButtons = 2, catalog = false }: {
  product: Product; selectedId?: string | null; onChange: (id: string) => void
  canSelect: (variant: ProductVariant) => boolean; name: string; maxButtons?: number; catalog?: boolean
}) {
  // WebKit теряет :focus-visible при переходе стрелкой между нативными radio.
  const [keyboard, setKeyboard] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!catalog || product.variants.length <= 1) return
    const node = container.current!
    const observer = new ResizeObserver(() => setWidth(node.clientWidth))
    setWidth(node.clientWidth); observer.observe(node)
    return () => observer.disconnect()
  }, [catalog, product.variants.length])
  const short = product.variants.length <= maxButtons && product.variants.every((variant) => variant.name.length <= 8)
    && (!catalog || width === null || width >= product.variants.length * 44 + (product.variants.length - 1) * 2)
  if (product.variants.length <= 1) {
    const variant = product.variants[0]
    return <div className="variant-single"><span>{variant?.name ?? 'Нет вариантов'}</span>
      {variant && !canSelect(variant) && <small>{!variant.available ? 'Нет в наличии' : 'Недоступно'}</small>}</div>
  }
  return <div ref={container} className="variant-picker">{short ? <fieldset className={`variant-buttons${catalog ? ' tile-variants' : ''}`} data-keyboard={keyboard || undefined}
    onKeyDown={() => setKeyboard(true)} onPointerDown={() => setKeyboard(false)} style={{ gridTemplateColumns: `repeat(${product.variants.length}, minmax(44px, 1fr))` }}>
    <legend className="sr-only">Фасовка: {product.name}</legend>
    {product.variants.map((variant) => <label key={variant.id} data-disabled={!canSelect(variant) || undefined}>
      <input className="sr-only" type="radio" name={name} value={variant.id} checked={selectedId === variant.id} disabled={!canSelect(variant)} onChange={() => onChange(variant.id)} />
      <span className="variant-chip">{variant.name}</span>{!variant.available && <small className={catalog ? 'sr-only' : undefined}>Нет в наличии</small>}
    </label>)}
  </fieldset> : <label className={`variant-select${catalog ? ' tile-variant-select' : ''}`}><span className="sr-only">Фасовка: {product.name}</span>
    <select value={selectedId ?? ''} onChange={(event) => onChange(event.target.value)}>
      <option value="" disabled>Фасовка</option>
      {product.variants.map((variant) => <option key={variant.id} value={variant.id} disabled={!canSelect(variant)}>{variant.name}{!variant.available ? ' · Нет в наличии' : ''}</option>)}
    </select>
  </label>}</div>
}
