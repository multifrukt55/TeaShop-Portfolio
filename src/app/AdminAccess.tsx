import { AdminInputDone } from './AdminInputDone'
import { AccessFailure, request } from './admin-api'
import { AdminCatalog } from './AdminCatalog'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { adminSections, type AdminSection, type AdminSessionView, type AdminAuthOptions } from '../domain/admin'
import { telegramLoginData } from '../platform/telegram/auth'
import { preloadProfileAccess, takeProfileAccess } from './admin-profile-access'

const messages: Record<string, string> = {
  OWNER_REQUIRED: 'У этого аккаунта нет доступа владельца.',
  TELEGRAM_AUTH_DENIED: 'Данные входа Telegram недействительны или устарели. Откройте приложение заново.',
  TELEGRAM_REPLAYED: 'Этот вход Telegram уже использован. Откройте приложение заново.',
  BROWSER_AUTH_DENIED: 'Код недействителен или истёк. Запросите новый код.',
  AUTH_RATE_LIMITED: 'Слишком много попыток. Подождите перед повторным входом.',
  OTP_PROVIDER_UNAVAILABLE: 'Сервис кодов временно недоступен. Повторите позже; отправка или проверка не подтверждена.',
  CSRF_DENIED: 'Обновите проверку сессии и повторите действие.',
  TELEGRAM_AUTH_NOT_CONFIGURED: 'Вход Telegram ещё не настроен. Повторите проверку позже.',
  BROWSER_AUTH_DISABLED: 'Вход по email сейчас отключён.',
}
export function AdminAccess({ standalone = false, onOpen, onDirtyChange, onBusyChange }: { standalone?: boolean; onOpen?: () => void; onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void }) {
  const dirty = useRef(false)
  const [editorBusy, setEditorBusy] = useState(false)
  const [productEditor, setProductEditor] = useState(false)
  const [state, setState] = useState<'loading' | 'login' | 'unavailable' | 'eligible' | 'authorized'>('loading')
  const [session, setSession] = useState<AdminSessionView | null>(null)
  const [authOptions, setAuthOptions] = useState<AdminAuthOptions>({ telegram: false, emailOtp: false })
  const [section, setSection] = useState<AdminSection>('products')
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [retry, setRetry] = useState(0)
  useEffect(() => { onBusyChange?.(editorBusy) }, [editorBusy, onBusyChange])
  useEffect(() => {
    const controller = new AbortController()
    takeProfileAccess().then(value => {
      if (controller.signal.aborted) return
      setSession(value.session)
      setState(standalone && value.state === 'eligible' ? 'login' : value.state)
      if (standalone && value.state !== 'authorized' && value.state !== 'unavailable') {
        request<AdminAuthOptions>('auth/options', undefined, undefined, controller.signal).then(options => {
          if (!controller.signal.aborted) setAuthOptions({ telegram: options.telegram === true, emailOtp: options.emailOtp === true })
        }).catch(() => { if (!controller.signal.aborted) setAuthOptions({ telegram: false, emailOtp: false }) })
      }
    })
    return () => controller.abort()
  }, [retry, standalone])
  function failure(error: unknown) {
    const code = error instanceof AccessFailure ? error.message : 'ADMIN_BACKEND_UNAVAILABLE'
    setMessage(messages[code] ?? 'Управление сейчас недоступно. Повторите проверку позже.')
    if (error instanceof AccessFailure && (error.status === 401 || error.status === 403)) {
      setSession(null); setState('login')
    }
    if (error instanceof AccessFailure && error.status === 503 && code !== 'OTP_PROVIDER_UNAVAILABLE') { setSession(null); setState('unavailable') }
  }
  async function login(path: string, body: unknown) {
    setBusy(true); setMessage('')
    try { const view = await request<AdminSessionView>(path, body); setSession(view); setState('authorized'); setEmail(''); setCode(''); setSent(false); if (!standalone) onOpen?.() }
    catch (error) { failure(error) } finally { setBusy(false) }
  }
  async function sendCode(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('')
    try { await request('auth/browser/start', { email }); setSent(true); setCode(''); setMessage('Если адрес добавлен владельцем, запрос кода принят. Проверьте почту; доставка письма не гарантирована.') }
    catch (error) { failure(error) } finally { setBusy(false) }
  }
  function openSection(next: AdminSection) {
    if (dirty.current && !window.confirm('Есть несохранённые изменения. Покинуть редактор?')) return
    setMessage('')
    setSection(next) // Every data/write endpoint still checks the current server session.
  }
  async function logout() {
    if (dirty.current && !window.confirm('Есть несохранённые изменения. Выйти без сохранения?')) return
    setBusy(true); setMessage('')
    try {
      await request('logout', {}, session?.csrfToken)
      setSession(null); setState('login'); setCode(''); setEmail(''); setSent(false)
    } catch (error) { failure(error) } finally { setBusy(false) }
  }
  const initDataAvailable = Boolean(telegramLoginData())
  // Покупательский Профиль не показывает формы, загрузку и служебные ошибки админки.
  if (!standalone) {
    if (state !== 'authorized' && state !== 'eligible') return <div className="admin-profile-slot" aria-hidden="true" />
    return <div className="admin-profile-slot"><button className="admin-profile-entry button-secondary" disabled={busy} onClick={() => {
      if (state === 'authorized') { preloadProfileAccess(); onOpen?.() }
      else {
        const initData = telegramLoginData()
        if (initData) void login('auth/telegram', { initData })
      }
    }}>Управление магазином</button></div>
  }
  return <section className="card admin-access" aria-labelledby="admin-access-title">
    <AdminInputDone />
    <h2 id="admin-access-title" className={productEditor ? 'visually-hidden' : undefined}>{state === 'authorized' ? 'Управление магазином' : 'Вход для владельца'}</h2>
    {state === 'loading' && <p role="status">Проверяем серверную сессию…</p>}
    {state === 'unavailable' && <>
      <p role="status">Управление ещё не подключено или временно недоступно. Покупательская витрина остаётся демонстрационной.</p>
      <button onClick={() => setRetry((value) => value + 1)}>Повторить проверку</button>
    </>}
    {state === 'login' && <div className="admin-login">
      <p>Доступ только для владельца, добавленного на сервере. Вход покупателя права управления не даёт.</p>
      {initDataAvailable && authOptions.telegram && <button className="button-primary" disabled={busy} onClick={() => {
        const initData = telegramLoginData()
        if (initData) void login('auth/telegram', { initData })
      }}>Войти через Telegram</button>}
      {!authOptions.emailOtp && <p>Вход владельца доступен через Telegram Mini App. Откройте этот Preview через согласованную кнопку вашего бота. Вход по email отложен.</p>}
      {authOptions.emailOtp && <form onSubmit={sent ? (event) => { event.preventDefault(); void login('auth/browser/verify', { email, code }) } : sendCode}>
        <label htmlFor="admin-email">Email владельца</label>
        <input id="admin-email" type="email" autoComplete="email" maxLength={254} required value={email} disabled={busy || sent} onChange={(event) => setEmail(event.target.value)} />
        {sent && <><label htmlFor="admin-code">Одноразовый код</label><input id="admin-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" minLength={6} maxLength={10} required value={code} onChange={(event) => setCode(event.target.value)} /></>}
        <button className="button-primary" disabled={busy}>{busy ? 'Проверяем…' : sent ? 'Подтвердить вход' : 'Получить код'}</button>
        {sent && <button type="button" disabled={busy} onClick={() => { setSent(false); setCode(''); setMessage('') }}>Другой адрес или новый код</button>}
      </form>}
    </div>}
    {state === 'authorized' && session && <>
      <div className="admin-workspace" data-product-editor={productEditor} data-section={section}>
        {!productEditor && <nav className="admin-sections" aria-label="Разделы управления">
          {adminSections.map((item) => <button key={item.id} disabled={busy || editorBusy} aria-current={section === item.id ? 'page' : undefined} onClick={() => openSection(item.id)}>{item.label}</button>)}
        </nav>}
        <section className="admin-section" aria-labelledby="admin-section-title">
          {section === 'products' ? <AdminCatalog key={section} section={section} csrf={session.csrfToken} onProductEditorChange={setProductEditor} onBusyChange={setEditorBusy} onDirtyChange={(value) => { dirty.current = value; onDirtyChange?.(value) }} /> : <>
          <h3 id="admin-section-title">{adminSections.find((item) => item.id === section)?.label}</h3>
          <p>{section === 'orders' ? 'Реальные заказы отключены. Создание, отправка и изменение заказов недоступны.' : section === 'images' ? 'Добавляйте фотографии и меняйте их порядок в редакторе товара.' : 'Каркас раздела. Чтение данных и редактирование будут подключены отдельным этапом.'}</p>
          {section !== 'images' && <p className="info-note">Операции недоступны. Сохранения и публикации сейчас не выполняются.</p>}
        </>}
        </section>
      </div>
      {!productEditor && <button disabled={busy || editorBusy} onClick={() => void logout()}>Выйти из управления</button>}
    </>}
    {message && <p role="status" className="admin-message">{message}</p>}
  </section>
}
