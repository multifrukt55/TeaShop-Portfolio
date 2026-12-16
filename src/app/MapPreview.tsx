import { useLayoutEffect, useRef, useState } from 'react'
import { fitMap } from './map-layout'
import { catalogLocations } from '../config/catalog-locations'

// Координаты относятся к сцене магазина. Рисунок и подписи масштабируются одним контейнером.
const coordinates = [[25, 12], [75, 19], [25, 30], [75, 37], [25, 48], [75, 55], [25, 66], [75, 73], [25, 84], [75, 91]]

export function MapPreview({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string) => void }) {
  const root = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = root.current!
    const update = () => { const { width, height } = element.getBoundingClientRect(); setSize({ width, height }) }
    update()
    element.focus({ preventScroll: true })
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const base = fitMap(size.width, size.height)
  const compact = base.width < 220 || base.height < 275
  const picker = compact && size.height >= 44
  const fitted = base
  const tiny = fitted.height < 150
  return (
    <section ref={root} className="tea-map" data-compact={compact || undefined} data-tiny={tiny || undefined} aria-label="Карта чайного мира" tabIndex={-1}>
      {picker && <label className="map-location-picker" title="Выбрать локацию"><span aria-hidden="true">10⌄</span><span className="sr-only">Локация карты</span>
        <select aria-label="Локация карты" value={selectedId ?? ''} onChange={(event) => onSelect(event.target.value)}>
          <option value="">Все 10 локаций</option>
          {catalogLocations.map((location) => <option key={location.id} value={location.id}>{location.label}</option>)}
        </select>
      </label>}
      <div className="map-viewport">
        <div className="map-scene" style={{ width: fitted.width, height: fitted.height }}>
          <svg className="map-landscape" viewBox="0 0 400 500" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <path className="map-land" d="M0 30Q100 0 150 60T300 20L400 0V500H0Z" />
            <path className="map-hills" d="M0 280Q60 120 110 200T230 170T400 220V500H0Z" />
            <path className="map-river" d="M220-20Q150 90 230 200T190 350T240 530" />
            <path className="map-mountains" d="m10 80 40-60 40 70 20-35 35 60M260 100l40-70 30 50 20-40 40 80" />
            <path className="map-gardens" d="M10 290q60-40 120 0m-110 20q60-40 120 0m130 80q50-40 120 0m-110 20q50-40 120 0" />
          </svg>
          <ol className="world-locations" hidden={tiny} inert={tiny}>
            {catalogLocations.map((location, index) => (
              <li key={location.id} style={{ left: `${coordinates[index][0]}%`, top: `${coordinates[index][1]}%` }}>
                <button aria-label={location.label} title={location.label} aria-pressed={selectedId === location.id} onClick={() => onSelect(location.id)}><span className="map-number" aria-hidden="true">{index + 1}</span><span className="map-label">{location.label}</span></button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}
