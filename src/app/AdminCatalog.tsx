import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CatalogValidationError, formatByn, publicationLabels, validateCommand, type CatalogCommand, type CatalogPage, type ProductInput } from '../domain/admin-catalog'
import { AdminVariants } from './AdminVariants'
import { AdminProductPhotos, type PhotoEditorState } from './AdminProductPhotos'
import { categoryBinding, existingUnit, saveLabel, selectMeasurementUnit, selectProductCategory } from './admin-product-editor'
import { missingProductData, productGroups, productPrices, thumbnailUrl } from './admin-product-list'
import { productIssues } from './admin-product-validation'
import { variantsForSave } from './admin-variant-editor'
import type { PublicationStatus, Unit } from '../domain/admin'
import { AccessFailure, request } from './admin-api'
import { FieldDone } from './AdminInputDone'
import { Icon } from './ui'

const empty: CatalogPage = { products: [], categories: [], locations: [], total: 0 }
const noPhotos: PhotoEditorState = { count: 0, pending: false, ids: [], dirty: false, localOnly: false }
const errorMessages: Record<string, string> = {
  CATALOG_MIGRATION_REQUIRED: 'Управление товарами временно недоступно. Повторите позже.',
  CATALOG_LIST_MIGRATION_REQUIRED: 'Обновление управления товарами ещё не завершено. Повторите позже.',
  CATALOG_CONFLICT: 'Карточка уже изменена в другом окне. Ваши изменения остаются в форме. Откройте актуальную версию перед повторным редактированием.',
  IDEMPOTENCY_CONFLICT: 'Этот запрос уже использован для других данных. Обновите проверку результата.',
  CATEGORY_UNAVAILABLE: 'Выбранная категория недоступна для публикации. Выберите доступную стандартную категорию.',
  LOCATION_UNAVAILABLE: 'Локация выбранной категории недоступна для публикации.',
  INVALID_CATALOG: 'Проверьте поля, фасовки и цены.',
  ADMIN_SESSION_REQUIRED: 'Сессия истекла или доступ отозван. Правки остаются в редакторе. Скопируйте нужный текст перед повторным входом.',
  MEDIA_NOT_FOUND: 'Одна из фотографий недоступна. Правки остаются в редакторе. Проверьте фотографии.',
  LOCATION_MISMATCH: 'Связи категории изменились. Правки остаются в редакторе.',
  UNIT_MISMATCH: 'Проверьте тип измерения товара. Количества и цены остаются в форме.',
  CSRF_DENIED: 'Проверка сессии устарела. Правки остаются в редакторе.',
  ORIGIN_DENIED: 'Сохранение с этого адреса запрещено. Используйте согласованный Preview.',
  PUBLISH_REQUIREMENTS: 'Для публикации проверьте категорию и фасовку с ценой и наличием.',
}
function errorText(error: unknown, fallback = 'Сервер не подтвердил результат. Изменения остаются в форме. Повторите сохранение, чтобы проверить результат.') {
  if (error instanceof CatalogValidationError) return error.message
  return error instanceof AccessFailure && errorMessages[error.message] || fallback
}
function fresh(): ProductInput {
  return { id: crypto.randomUUID(), revision: 0, name: '', description: '', status: 'draft', displayOrder: 0, categoryIds: [], locationIds: [], variants: [], measurementUnit: 'g', measurementUnitExplicit: false }
}
export function AdminCatalog({ csrf, onDirtyChange, onBusyChange, onProductEditorChange }: { section?: 'products'; csrf: string; onDirtyChange: (dirty: boolean) => void; onBusyChange: (busy: boolean) => void; onProductEditorChange?: (open: boolean) => void }) {
  const [data, setData] = useState(empty), [loading, setLoading] = useState(true), [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState(''), [status, setStatus] = useState('all'), [scope, setScope] = useState(''), [offset, setOffset] = useState(0), [reload, setReload] = useState(0)
  const [draft, setDraft] = useState<ProductInput | null>(null), [baseline, setBaseline] = useState('')
  const [message, setMessage] = useState(''), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false), [opening, setOpening] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({}), [weights, setWeights] = useState<Record<string,string>>({}), [persistedIds, setPersistedIds] = useState<string[]>([])
  const [serverIssues, setServerIssues] = useState<Record<string,string>>({}), [validationAttempt, setValidationAttempt] = useState(0), [validationStatus, setValidationStatus] = useState<PublicationStatus>('draft')
  const [pending, setPending] = useState<CatalogCommand | null>(null), [photoState, setPhotoState] = useState(noPhotos)
  useEffect(() => {
    if (!message || failed || draft) return
    const timer = setTimeout(() => setMessage(''), 4000)
    return () => clearTimeout(timer)
  }, [message, failed, draft])
  const receivedAt = useRef(0)
  const saving = useRef(false), heading = useRef<HTMLHeadingElement>(null), listScroll = useRef<{ y: number; id?: string; top?: number }>({ y: 0 }), restoreList = useRef(false), detailRequest = useRef<AbortController | null>(null)
  const onPhotoChange = useCallback((value: PhotoEditorState) => { setPhotoState(value); if (value.dirty || value.pending) setMessage('') }, [])
  const productOpen = Boolean(draft)
  useEffect(() => { onProductEditorChange?.(productOpen); return () => onProductEditorChange?.(false) }, [productOpen, onProductEditorChange])
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false) }, [busy, onBusyChange])
  const notifyDirty = useRef(onDirtyChange)
  useEffect(() => { notifyDirty.current = onDirtyChange }, [onDirtyChange])
  const dirty = photoState.dirty || photoState.pending || Boolean(draft && JSON.stringify({ draft, prices, weights }) !== baseline)
  useEffect(() => { notifyDirty.current(dirty || busy || Boolean(pending)); return () => notifyDirty.current(false) }, [dirty, busy, pending])
  const openedId = draft?.id
  useLayoutEffect(() => {
    if (openedId) { heading.current?.focus({ preventScroll: true }); window.scrollTo(0, 0) }
  }, [openedId])
  useLayoutEffect(() => {
    if (productOpen || !restoreList.current || loading || loadError) return
    let settle = 0
    const frame = requestAnimationFrame(() => { settle = requestAnimationFrame(() => {
      const saved = listScroll.current
      const anchor = saved.id && document.querySelector<HTMLElement>(`[data-product-row="${saved.id}"]`)
      if (anchor && saved.top !== undefined) window.scrollBy({ top: anchor.getBoundingClientRect().top - saved.top, behavior: 'instant' })
      else window.scrollTo({ top: saved.y, behavior: 'instant' })
      restoreList.current = false
    }) })
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(settle) }
  }, [productOpen, loading, loadError])
  useEffect(() => {
    if (!validationAttempt) return
    const frame = requestAnimationFrame(() => { const field = document.querySelector<HTMLElement>('.admin-editor [aria-invalid="true"]'); field?.focus({ preventScroll: true }); field?.scrollIntoView({ block: 'nearest' }) })
    return () => cancelAnimationFrame(frame)
  }, [validationAttempt])
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const [type, id] = scope.split(':')
      const query = new URLSearchParams({ view: 'locations', search, status, offset: String(offset), ...(id ? { [type]: id } : {}) })
      request<CatalogPage>(`catalog?${query}`, undefined, undefined, controller.signal).then(view => {
        if (!controller.signal.aborted) { if (offset && offset >= view.total) { setOffset(Math.max(0, Math.floor((view.total - 1) / 30) * 30)); return } receivedAt.current = performance.now(); setData(view); setLoading(false); setLoadError('') }
      }).catch(error => { if (!controller.signal.aborted) { setLoadError(errorText(error, 'Не удалось загрузить товары. Повторите загрузку.')); setLoading(false) } })
    }, search ? 120 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [search, status, scope, offset, reload])
  useEffect(() => () => detailRequest.current?.abort(), [])
  function edit(entity: ProductInput) {
    const product = { ...entity, measurementUnit: existingUnit(entity) ?? 'g', measurementUnitExplicit: entity.measurementUnitExplicit ?? entity.revision > 0 }
    const initialWeights = Object.fromEntries(product.variants.map(row => [row.id, String(row.amount).replace('.', ',')]))
    const values = Object.fromEntries(product.variants.map(v => [v.id, formatByn(v.priceMinor)]))
    setWeights(initialWeights); setPrices(values); setValidationAttempt(0); setServerIssues({}); setPersistedIds(product.revision ? product.variants.map(v => v.id) : [])
    setPhotoState({ ...noPhotos, ids: product.images?.map(row => row.id) ?? [] }); setDraft(structuredClone(product)); setBaseline(JSON.stringify({ draft: product, prices: values, weights: initialWeights })); setMessage(''); setPending(null)
  }
  async function open(product: ProductInput, timestamp: number, top: number) {
    listScroll.current = { y: window.scrollY, id: product.id, top }
    const age = (timestamp > 1e12 ? timestamp - performance.timeOrigin : timestamp) - receivedAt.current
    if (age >= 0 && age < 10000) { edit(product); return }
    detailRequest.current?.abort(); const controller = new AbortController(); detailRequest.current = controller; setOpening(product.id); setMessage('')
    try { const page = await request<CatalogPage>(`products/${product.id}`, undefined, undefined, controller.signal); if (!controller.signal.aborted) { setData(current => ({ ...current, categories: page.categories, locations: page.locations, editor: page.editor })); edit(page.products[0]) } }
    catch (error) { if (!controller.signal.aborted) { setMessage(errorText(error, 'Не удалось открыть карточку. Попробуйте ещё раз.')); setFailed(true) } }
    finally { if (!controller.signal.aborted) setOpening('') }
  }
  function change(patch: Partial<ProductInput>) { setDraft(value => value ? { ...value, ...patch } : value); setServerIssues({}); setMessage(''); setPending(null) }
  function closeEditor() { restoreList.current = true; setDraft(null); setPhotoState(noPhotos); setPending(null) }
  function leave() { if (busy || pending || dirty && !window.confirm('Отменить несохранённые изменения?')) return; closeEditor(); setMessage('') }
  async function save(nextStatus: PublicationStatus, retry = false) {
    if (!draft || saving.current) return
    const target = retry && pending ? pending.entity.status : nextStatus
    setMessage(''); setServerIssues({}); setFailed(false); setValidationStatus(target); setValidationAttempt(value => value + 1)
    const issues = productIssues(draft, prices, weights, target)
    if (Object.keys(issues).length) { setMessage('Не сохранено. Исправьте отмеченные поля.'); setFailed(true); return }
    if (data.media && !draft.categoryIds.length && target === 'draft' && data.drafts?.version !== 1) { setServerIssues({ category: 'Выберите категорию для сохранения на этом сервере' }); setMessage('Не сохранено. На этом сервере пока нужна категория. Введённые данные остаются только в форме.'); setFailed(true); return }
    if (photoState.localOnly || photoState.pending || photoState.unresolved) { setMessage('Не сохранено. Дождитесь проверки фото или уберите незавершённое фото.'); setFailed(true); return }
    let command: CatalogCommand
    try { command = retry && pending ? pending : validateCommand('products', { requestId: crypto.randomUUID(), entity: { ...draft, status: target, variants: variantsForSave(draft.variants, prices), ...(data.media ? { imageIds: photoState.ids, measurementUnit: unit } : {}) } }) }
    catch (error) { setMessage(`Не сохранено. ${errorText(error)}`); setFailed(true); return }
    saving.current = true; setBusy(true); setMessage(''); setPending(command)
    try { const saved = await request<ProductInput>('products/save', command, csrf); closeEditor(); setMessage(saved.status === 'published' ? draft.status === 'published' ? 'Изменения сохранены' : 'Товар опубликован' : 'Сохранено в архив'); setFailed(false); setLoading(true); setReload(v => v + 1) }
    catch (error) { setMessage((error instanceof AccessFailure && error.status < 500 ? 'Не сохранено. ' : 'Сохранение не подтверждено. ') + errorText(error)); setFailed(true); if (error instanceof AccessFailure && error.status >= 400 && error.status < 500) setPending(null) }
    finally { saving.current = false; setBusy(false) }
  }
  const hasLegacyCategories = (draft?.categoryIds.length ?? 0) > 1
  const binding = draft?.categoryIds.length === 1 ? categoryBinding(data, draft.categoryIds[0]) : null
  const unit = draft ? existingUnit(draft) ?? 'g' : 'g'
  const fieldIssues = { ...serverIssues, ...(draft && validationAttempt ? productIssues(draft, prices, weights, validationStatus) : {}) }
  function chooseCategory(id: string) {
    if (!draft || id === 'legacy') return
    try {
      const next = id ? selectProductCategory(data, draft, id) : { categoryIds: [], locationIds: [] }
      if (hasLegacyCategories) {
        const prompt = id
          ? 'Заменить все прежние категории и привязки к карте выбранной категорией?'
          : 'Убрать все прежние категории и привязки к карте?'
        if (!window.confirm(`${prompt} Фасовки и цены сохранятся.`)) return
      }
      change(next)
    } catch (error) {
      setMessage(errorText(error))
      setFailed(true)
    }
  }
  function filter(action: () => void) { action(); setOffset(0); setLoading(true); setMessage('') }
  return <div className={`admin-catalog${draft ? ' admin-product-editor' : ''}`}>
    {draft && <div className="admin-editor-top"><button type="button" disabled={busy || Boolean(pending)} onClick={leave}>← К списку товаров</button><span className="admin-publication" data-status={draft.status}>{publicationLabels[draft.status]}</span></div>}
    <div className="admin-products-heading"><h3 id="admin-section-title" ref={heading} tabIndex={-1}>{draft ? draft.revision ? 'Редактирование товара' : 'Новый товар' : 'Товары'}</h3>{!draft && <button className="button-primary" disabled={loading} onClick={() => { listScroll.current = { y: window.scrollY }; edit(fresh()) }}>＋ Добавить</button>}</div>
    {loading && !draft && <p role="status">Загружаем товары…</p>}
    {loadError && !draft && <div role="alert"><p>{loadError}</p><button disabled={loading} onClick={() => { setLoading(true); setReload(v => v + 1) }}>Повторить загрузку</button></div>}
    {!draft && <>
      <div className="admin-product-filters"><label className="admin-search"><span className="visually-hidden">Найти товар</span><Icon name="search" /><input type="search" aria-label="Найти товар" placeholder="Найти товар" maxLength={100} value={search} onChange={event => filter(() => setSearch(event.target.value))} /></label>
        <label><span className="visually-hidden">Категория или локация</span><select aria-label="Категория или локация" value={scope} onChange={event => filter(() => setScope(event.target.value))}><option value="">Все категории и локации</option><optgroup label="Категории">{data.categories.map(row => <option key={row.id} value={`category:${row.id}`}>{row.name}{row.status === 'published' ? '' : ' · Архив'}</option>)}</optgroup><optgroup label="Локации">{data.locations.map(row => <option key={row.id} value={`location:${row.id}`}>{row.name}</option>)}</optgroup></select></label>
        <div className="admin-status-filter" role="group" aria-label="Статус">{[['all','Все'],['published','Опубликовано'],['unpublished','Архив']].map(([value, label]) => <button key={value} type="button" aria-pressed={status === value} onClick={() => { if (status !== value) filter(() => setStatus(value)) }}>{label}</button>)}</div>
      </div>
      {!loadError && <><p className="admin-result-count" aria-live="polite">Найдено: {data.total}</p>
        <div className="admin-product-groups" aria-busy={loading}>{productGroups(data, scope.startsWith('location:') ? scope.slice(9) : undefined).map(group => <section className="admin-location-group" key={group.id}><h4>{group.name} <span>· {group.total}</span></h4><ul>{group.products.map(product => {
          const pricesText = productPrices(product)
          const missingText = missingProductData(product)
          return <li key={product.id}><button className="admin-product-row" data-product-row={product.id} aria-label={`Редактировать: ${product.name}`} disabled={loading || Boolean(opening)} onClick={event => void open(product, event.timeStamp, event.currentTarget.getBoundingClientRect().top)}>
          {product.images?.[0] ? <img src={thumbnailUrl(product.images[0].id)} alt="" width={80} height={80} loading="lazy" decoding="async" /> : <span className="admin-product-placeholder"><Icon name="cup" /><small>Нет фото</small></span>}
          <span className="admin-product-summary"><strong>{product.name}</strong><span className="admin-product-links">{product.categoryIds.map(id => data.categories.find(c => c.id === id)?.name ?? 'Недоступная категория').join(', ') || 'Без категории'} · {product.locationIds.map(id => data.locations.find(l => l.id === id)?.name ?? 'Без локации').join(', ') || 'Без локации'}</span><span className="admin-publication" data-status={product.status}>{publicationLabels[product.status]}</span>{pricesText && <span className="admin-product-prices">{pricesText}</span>}{missingText && <small>{missingText}</small>}</span><Icon name="arrow" />
        </button>{opening === product.id && <span role="status">Открываем карточку…</span>}</li>
        })}</ul></section>)}</div>
        {!data.total && !loading && <p>Товаров не найдено.</p>}
        {data.total > 30 && <div className="admin-pagination"><button disabled={loading || offset === 0} onClick={() => { setOffset(Math.max(0, offset - 30)); setLoading(true) }}>Назад</button><span>{offset + 1}–{offset + data.products.length} из {data.total}</span><button disabled={loading || offset + 30 >= data.total} onClick={() => { setOffset(offset + 30); setLoading(true) }}>Далее</button></div>}
      </>}
    </>}
    {draft && <form noValidate onSubmit={event => { event.preventDefault(); void save(draft.status === 'published' ? 'published' : 'draft') }}><fieldset className="admin-editor" disabled={busy || Boolean(pending)}>
      <AdminProductPhotos key={`${draft.id}:${draft.revision}`} productId={draft.id} csrf={csrf} persistent={data.media?.version === 1} initial={draft.images} onChange={onPhotoChange} />
      <label>Название<span className="admin-field-control"><input aria-label="Название" enterKeyHint="done" data-validation-key="name" aria-invalid={Boolean(fieldIssues.name)} maxLength={200} value={draft.name} onChange={event => change({ name: event.target.value })} /><FieldDone label="название" /></span>{fieldIssues.name && <span className="admin-field-error" role="alert">{fieldIssues.name}</span>}</label>
      <label>Описание<span className="admin-field-control"><textarea enterKeyHint="enter" aria-label="Описание" rows={3} maxLength={10000} value={draft.description} onChange={event => change({ description: event.target.value })} /><FieldDone label="описание" /></span></label>
      <label>Категория<select data-validation-key="category" aria-invalid={Boolean(fieldIssues.category)} aria-label="Категория" value={hasLegacyCategories ? 'legacy' : draft.categoryIds[0] ?? ''} onChange={event => chooseCategory(event.target.value)}>{hasLegacyCategories && <option value="legacy" disabled>Несколько прежних категорий</option>}<option value="">Без категории</option>{data.categories.map(category => <option key={category.id} value={category.id} disabled={!categoryBinding(data, category.id)}>{category.name}{category.status === 'published' ? '' : ' · Архив'}</option>)}</select>{fieldIssues.category && <span className="admin-field-error" role="alert">{fieldIssues.category}</span>}</label>
      {binding && <p className="admin-category-hint">На карте: {binding.location}</p>}
      <fieldset className="admin-unit-choice"><legend>Единица измерения</legend><div role="group" aria-label="Единица измерения">{(['g','pcs'] as Unit[]).map(value => <button type="button" aria-pressed={unit === value} key={value} onClick={() => { const next = selectMeasurementUnit(draft, value); if (unit !== value) { setPrices({}); setWeights({}); setValidationAttempt(0) } change(unit === value ? next : { ...next, variants: [] }) }}>{value === 'g' ? 'Граммы' : 'Штуки'}</button>)}</div></fieldset>
      {fieldIssues.availability && <p className="admin-field-error" role="alert">{fieldIssues.availability}</p>}
      <AdminVariants key={`${draft.id}:${unit}`} variants={draft.variants} prices={prices} persistedIds={persistedIds} unit={unit} weights={weights} issues={fieldIssues} onWeightsChange={values => { setWeights(values); setMessage('') }} onChange={(variants, values) => { change({ variants }); setPrices(values) }} />
      <div className="admin-save-actions"><button className="button-primary" type="submit" disabled={photoState.pending || photoState.unresolved || photoState.localOnly}>{saveLabel(draft.status)}</button>{draft.status !== 'published' && <button type="button" disabled={photoState.pending || photoState.unresolved || photoState.localOnly} onClick={() => void save('published')}>Опубликовать</button>}{draft.status === 'published' && <button type="button" disabled={photoState.pending || photoState.unresolved || photoState.localOnly} onClick={() => void save('draft')}>В архив</button>}</div>
    </fieldset></form>}
    {busy && <p role="status">Сохраняем карточку…</p>}
    {pending && !busy && <><button className="button-primary" onClick={() => void save(pending.entity.status, true)}>Повторить сохранение</button><p className="helper">Результат пока не подтверждён. Правки остаются в редакторе до подтверждения.</p></>}
    {message && <p role={failed ? 'alert' : 'status'} className={draft || failed ? 'admin-message' : 'admin-message admin-save-notice'}>{message}</p>}
  </div>
}
