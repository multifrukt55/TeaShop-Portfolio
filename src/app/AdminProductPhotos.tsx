import { thumbnailSource } from './admin-product-list'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { photoLimit } from './admin-product-photos'
import type { ProductPhoto } from '../domain/admin-catalog'
import { PhotoQueue, type PhotoJob } from './admin-photo-queue'
import { photoActions } from './admin-photo-transport'
import { photoReport } from './admin-photo-diagnostics'

export interface PhotoEditorState { count: number; pending: boolean; ids: string[]; dirty: boolean; localOnly: boolean; unresolved?: boolean }
const noPhotos: ProductPhoto[] = []
const labels = { queued: 'В очереди', preview: 'Превью…', reserve: 'Подготовка…', upload: 'Передача', finalize: 'Проверка…', display: 'Открытие…', ready: '', error: 'Ошибка', cancelled: 'Отменено' }
type Lift = { id: string; x: number; y: number; width: number; height: number; host: Element }
export function AdminProductPhotos({ onChange, initial = noPhotos, productId, csrf, persistent = false }: { onChange: (state: PhotoEditorState) => void; initial?: ProductPhoto[]; productId: string; csrf: string; persistent?: boolean }) {
  const [queue] = useState(() => new PhotoQueue(photoActions(productId, csrf), initial, persistent))
  const [photos, setPhotos] = useState<PhotoJob[]>(() => queue.snapshot()), [error, setError] = useState(''), [notice, setNotice] = useState(''), [lift, setLift] = useState<Lift | null>(null), [details, setDetails] = useState<string | null>(null), [copyFallback, setCopyFallback] = useState('')
  const gallery = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null), grid = useRef<HTMLDivElement>(null), instruction = useId()
  const drag = useRef<{ id: string; x: number; y: number; lastY: number; dx: number; dy: number; width: number; height: number; original: string[]; source: 'touch' | 'pointer'; armed: boolean; timer: ReturnType<typeof setTimeout>; frame?: number; scroll: HTMLElement | null } | null>(null)
  const keyboardOrder = useRef<string[] | null>(null)
  useEffect(() => {
    const update = (jobs: PhotoJob[]) => {
      setPhotos(jobs)
      const unresolved = jobs.some(photo => photo.stage !== 'ready')
      onChange({ count: jobs.length, ids: jobs.filter(photo => photo.stage === 'ready').map(photo => photo.id), pending: jobs.some(photo => !['ready', 'error', 'cancelled'].includes(photo.stage)), dirty: unresolved || JSON.stringify(jobs.map(p => p.id)) !== JSON.stringify(initial.map(p => p.id)), localOnly: !persistent && jobs.length > 0, unresolved })
    }
    update(queue.snapshot()); return queue.subscribe(update)
  }, [queue, onChange, persistent, initial])
  useEffect(() => () => { queue.dispose() }, [queue])
  useEffect(() => {
    const element = grid.current
    if (!element) return
    function begin(id: string, x: number, y: number, source: 'touch' | 'pointer') {
      finish(true)
      const thumb = element!.querySelector<HTMLElement>(`[data-photo-id="${id}"] .admin-photo-thumb`), rect = thumb?.getBoundingClientRect()
      if (!rect) return
      let scroll: HTMLElement | null = thumb!.parentElement
      while (scroll && !/(auto|scroll)/.test(getComputedStyle(scroll).overflowY)) scroll = scroll.parentElement
      const state = { id, x, y, source, lastY: y, dx: x - rect.x, dy: y - rect.y, width: rect.width, height: rect.height, original: queue.snapshot().map(row => row.id), armed: false, timer: setTimeout(() => { state.armed = true; setLift({ id, x: rect.x, y: rect.y, width: rect.width, height: rect.height, host: element!.closest('.app') ?? document.body }); state.frame = requestAnimationFrame(autoScroll) }, 350), frame: undefined as number | undefined, scroll }
      drag.current = state
    }
    function autoScroll() {
      const active = drag.current
      if (!active?.armed) return
      const rect = active.scroll?.getBoundingClientRect(), top = Math.max(0, rect?.top ?? 0), bottom = Math.min(innerHeight, rect?.bottom ?? innerHeight)
      const by = active.lastY < top + 55 ? -8 : active.lastY > bottom - 55 ? 8 : 0
      if (by) { if (active.scroll) active.scroll.scrollBy(0, by); else window.scrollBy(0, by) }
      active.frame = requestAnimationFrame(autoScroll)
    }
    function finish(cancel: boolean) {
      const active = drag.current
      if (!active) return
      clearTimeout(active.timer); if (active.frame) cancelAnimationFrame(active.frame)
      if (active.armed && cancel) queue.restoreOrder(active.original)
      if (active.armed && !cancel) setNotice('Порядок изменён. Первое фото — главное.')
      drag.current = null; setLift(null)
    }
    function move(x: number, y: number) {
      const active = drag.current
      if (!active) return
      if (!active.armed) { if (Math.hypot(x - active.x, y - active.y) > 8) finish(false); return }
      active.lastY = y
      setLift({ id: active.id, x: x - active.dx, y: y - active.dy, width: active.width, height: active.height, host: element!.closest('.app') ?? document.body })
      const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-photo-id]')?.dataset.photoId
      if (target) queue.move(active.id, queue.snapshot().findIndex(row => row.id === target))
    }
    const targetId = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>('.admin-photo-thumb')?.closest<HTMLElement>('[data-photo-id]')?.dataset.photoId : undefined
    const touchStart = (event: TouchEvent) => { const id = targetId(event.target); if (event.touches.length !== 1) finish(true); else if (id) begin(id, event.touches[0].clientX, event.touches[0].clientY, 'touch') }
    const touchMove = (event: TouchEvent) => { if (drag.current?.source !== 'touch') return; if (event.touches.length !== 1) { finish(true); return } if (drag.current?.armed) event.preventDefault(); const touch = event.touches[0]; if (touch) move(touch.clientX, touch.clientY) }
    const pointerDown = (event: PointerEvent) => { if (drag.current?.source === 'touch') return; const id = targetId(event.target); if (event.pointerType !== 'touch' && event.button === 0 && id) begin(id, event.clientX, event.clientY, 'pointer') }
    const pointerMove = (event: PointerEvent) => { if (drag.current?.source === 'pointer' && event.pointerType !== 'touch') move(event.clientX, event.clientY) }
    const end = () => { if (drag.current?.source === 'touch') finish(false) }, pointerEnd = () => { if (drag.current?.source === 'pointer') finish(false) }, pointerCancel = () => { if (drag.current?.source === 'pointer') finish(true) }, cancel = () => finish(true), key = (event: KeyboardEvent) => { if (event.key === 'Escape') finish(true) }, visibility = () => { if (document.hidden) finish(true) }
    element.addEventListener('touchstart', touchStart, { passive: true }); element.addEventListener('touchmove', touchMove, { passive: false })
    element.addEventListener('touchend', end); element.addEventListener('touchcancel', cancel)
    element.addEventListener('pointerdown', pointerDown); window.addEventListener('pointermove', pointerMove); window.addEventListener('pointerup', pointerEnd); window.addEventListener('pointercancel', pointerCancel); window.addEventListener('blur', cancel); window.addEventListener('keydown', key); document.addEventListener('visibilitychange', visibility)
    return () => { finish(true); element.removeEventListener('touchstart', touchStart); element.removeEventListener('touchmove', touchMove); element.removeEventListener('touchend', end); element.removeEventListener('touchcancel', cancel); element.removeEventListener('pointerdown', pointerDown); window.removeEventListener('pointermove', pointerMove); window.removeEventListener('pointerup', pointerEnd); window.removeEventListener('pointercancel', pointerCancel); window.removeEventListener('blur', cancel); window.removeEventListener('keydown', key); document.removeEventListener('visibilitychange', visibility) }
  }, [queue])
  function add(files: File[]) { try { queue.add(files); setError('') } catch (error) { setError(error instanceof Error ? error.message : 'Не удалось выбрать фото.') } }
  async function copy() {
    const report = photoReport(queue.snapshot())
    try { await navigator.clipboard.writeText(report); setNotice('Отчёт скопирован.'); setCopyFallback('') }
    catch { setCopyFallback(report) }
  }
  const selected = photos.find(photo => photo.id === details), lifted = photos.find(photo => photo.id === lift?.id)
  return <section className="admin-photos" aria-label="Фотографии товара">
    <div className="admin-block-title"><strong>Фотографии</strong><span>{photos.length} / {photoLimit}</span></div>
    <div ref={grid} className="admin-photo-grid" role="list" aria-label="Порядок фотографий">
      {photos.map((photo, index) => <div role="listitem" className="admin-photo" key={photo.id} data-photo-id={photo.id} data-primary={index === 0} data-dragging={lift?.id === photo.id} data-stage={photo.stage}>
        <button type="button" className="admin-photo-thumb" aria-label={`Переместить фото ${index + 1}`} aria-describedby={instruction} onClick={() => { if (photo.error) setDetails(photo.id) }} onContextMenu={event => event.preventDefault()} onKeyDown={event => {
          if (event.key === 'Escape') { if (keyboardOrder.current) queue.restoreOrder(keyboardOrder.current); keyboardOrder.current = null; return }
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); keyboardOrder.current = null; setNotice('Порядок фотографий сохранён в редакторе.'); return }
          const to = event.key === 'Home' ? 0 : event.key === 'End' ? photos.length - 1 : index + ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[event.key] ?? 0)
          if (to !== index) { event.preventDefault(); keyboardOrder.current ??= queue.snapshot().map(row => row.id); queue.move(photo.id, to); setNotice('Порядок изменён. Enter — подтвердить, Escape — отменить.') }
        }}>{photo.src ? <img src={thumbnailSource(photo.src)} loading="lazy" decoding="async" alt={`Фото ${index + 1}${index === 0 ? ', главное' : ''}`} draggable={false} onError={() => queue.displayFailure(photo.id)} /> : <span aria-hidden="true">…</span>}</button>
        <button className="admin-photo-remove" type="button" aria-label={`Удалить фото ${index + 1}`} onClick={() => { queue.remove(photo.id); if (details === photo.id) setDetails(null) }}>×</button>
        {photo.stage !== 'ready' && <div className="admin-photo-state" role="status">{labels[photo.stage]}{photo.stage === 'upload' ? ` ${photo.progress}%` : ''}</div>}
        {['error', 'cancelled'].includes(photo.stage) && <button className="admin-photo-retry" type="button" onClick={() => { setDetails(photo.id); queue.retry(photo.id) }} aria-label={`Повторить фото ${index + 1}`}>↻</button>}
      </div>)}
      {photos.length < photoLimit && <button type="button" className="admin-photo-add" aria-label="Добавить фотографии" onClick={() => gallery.current?.click()}>＋</button>}
    </div>
    {lift && lifted && createPortal(<div className="admin-photo-lift" aria-hidden="true" style={{ left: lift.x, top: lift.y, width: lift.width, height: lift.height }}>{lifted.src ? <img src={thumbnailSource(lifted.src)} alt="" draggable={false} /> : '…'}</div>, lift.host)}
    <div className="admin-photo-sources"><button type="button" disabled={photos.length >= photoLimit} onClick={() => camera.current?.click()}>Камера</button><button type="button" disabled={photos.length >= photoLimit} onClick={() => gallery.current?.click()}>Из галереи</button></div>
    <input hidden ref={gallery} aria-label="Фото из галереи" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; add(files) }} />
    <input hidden ref={camera} aria-label="Фото с камеры" type="file" accept="image/*" capture="environment" onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; add(files) }} />
    {photos.some(photo => photo.error) && <div className="admin-photo-feedback" role="alert"><p>{selected?.error || photos.find(photo => photo.error)?.error}</p><button type="button" onClick={() => void copy()}>Скопировать отчёт об ошибке</button></div>}
    {copyFallback && <label>Отчёт для копирования<textarea readOnly aria-label="Отчёт об ошибке фото" value={copyFallback} onFocus={event => event.target.select()} /></label>}
    {!persistent && <p className="helper admin-photo-warning">Доступно только временное превью. Перед сохранением уберите эти фото.</p>}
    <p id={instruction} className="visually-hidden">Удерживайте миниатюру и перемещайте. Для прокрутки двигайте сразу. Клавиатура: стрелки, Home и End, Enter — подтвердить, Escape — отменить.</p>
    {error && <p role="alert">{error}</p>}<span className="visually-hidden" role="status">{notice}</span>
  </section>
}
