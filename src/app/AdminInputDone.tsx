import { useEffect } from 'react'

type Editable = HTMLInputElement | HTMLTextAreaElement
function editable(target: EventTarget | null): target is Editable {
  return (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement && ['text','number','email','search','tel','url','password'].includes(target.type)) && !target.readOnly && !target.disabled && Boolean(target.closest('.admin-access'))
}
function finishAdminInput(field: Element | null) {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.blur()
  // Telegram >= 9.1 provides hideKeyboard. Feature detection keeps older clients usable.
  const web = window.Telegram?.WebApp
  try { if (web?.isVersionAtLeast?.('9.1') && (web.initData || web.platform && web.platform !== 'unknown')) web.hideKeyboard?.() } catch { /* blur still completes input on unsupported clients. */ }
}
/** A field-local action, in a reserved slot: never a viewport toolbar or a submit button. */
export function FieldDone({ label }: { label: string }) {
  return <button type="button" className="admin-field-done" data-field-done aria-label={`Готово: ${label}`} title="Готово" onPointerDown={event => event.preventDefault()} onClick={event => finishAdminInput(event.currentTarget.parentElement?.querySelector('input,textarea') ?? null)}>✓</button>
}
/** Let the browser position its caret first; correct only occlusion after resize settles. */
export function AdminInputDone() {
  useEffect(() => {
    const viewport = window.visualViewport
    let timer: ReturnType<typeof setTimeout>, field: Editable | null = null, host: HTMLElement | null = null, down: { x: number; y: number } | null = null
    function visible() {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!host?.isConnected) return
        host.style.setProperty('--admin-keyboard-inset', `${Math.max(0, innerHeight - (viewport?.height ?? innerHeight))}px`)
        if (!field?.isConnected || document.activeElement !== field) return
        const top = viewport?.offsetTop ?? 0, bottom = top + (viewport?.height ?? innerHeight), rect = field.getBoundingClientRect()
        const delta = rect.bottom > bottom - 12 ? rect.bottom - bottom + 12 : rect.top < top + 12 ? rect.top - top - 12 : 0
        if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' })
      }, 120)
    }
    function focus(event: FocusEvent) { if (editable(event.target)) { field = event.target; host = field.closest<HTMLElement>('.admin-access'); visible() } }
    function key(event: KeyboardEvent) {
      if (event.key === 'Enter' && !event.isComposing && editable(event.target) && event.target instanceof HTMLInputElement) {
        event.preventDefault(); event.stopPropagation(); finishAdminInput(event.target)
      }
    }
    function start(event: PointerEvent) { down = { x: event.clientX, y: event.clientY } }
    function end(event: PointerEvent) {
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 8 && editable(document.activeElement) && event.target instanceof Element && !event.target.closest('input,textarea,label,[data-field-done]')) finishAdminInput(document.activeElement)
      down = null
    }
    document.addEventListener('focusin', focus); document.addEventListener('keydown', key, true); document.addEventListener('pointerdown', start, true); document.addEventListener('pointerup', end, true)
    viewport?.addEventListener('resize', visible); window.addEventListener('resize', visible)
    return () => { host?.style.removeProperty('--admin-keyboard-inset'); clearTimeout(timer); document.removeEventListener('focusin', focus); document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', start, true); document.removeEventListener('pointerup', end, true); viewport?.removeEventListener('resize', visible); window.removeEventListener('resize', visible) }
  }, [])
  return null
}
