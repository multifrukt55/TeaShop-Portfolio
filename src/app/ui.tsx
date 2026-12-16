import type { Tab } from './navigation'

type IconName = Tab | 'leaf' | 'cup' | 'arrow' | 'arrow-left' | 'shuffle' | 'map' | 'list' | 'search' | 'trash'

const paths: Record<IconName, string> = {
  search: 'M21 21l-6-6M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  home: 'm3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  catalog: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  cart: 'M6 7h14l-2 10H8L5 3H2M9 21h.01M17 21h.01',
  profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2',
  leaf: 'M20 3C9 2 3 7 5 14c2 7 15 7 15-11ZM4 21 15 10',
  cup: 'M4 9h13v6a6 6 0 0 1-12 0V9Zm13 1h2a3 3 0 0 1 0 6h-2M3 22h16M8 5V2M13 5V2',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  'arrow-left': 'M20 12H4m6-6-6 6 6 6',
  shuffle: 'm3 5 4 0 10 14h4m-4-4 4 4-4 3M3 19h4l10-14h4m-4-3 4 3-4 4',
  map: 'm3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2Zm6-2v16m6-14v16',
  list: 'M9 5h12M9 12h12M9 19h12M3 5h.01M3 12h.01M3 19h.01',
}

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>
}

export function PhotoPlaceholder() {
  return (
    <div className="photo-placeholder">
      <span className="placeholder-cup" aria-hidden="true"><Icon name="cup" /></span>
      <span>Фото товара пока не добавлено</span>
    </div>
  )
}
