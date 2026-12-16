import { FieldDone } from './AdminInputDone'
import { useEffect, useId, useRef, useState } from 'react'
import type { VariantInput } from '../domain/admin-catalog'
import type { Unit } from '../domain/admin'
import { weightKey, priceKey, type FieldIssues } from './admin-product-validation'
import { matchingVariant, parseVariantSize, quickAmounts, variantLabel } from './admin-variant-editor'

export function AdminVariants({ variants, prices, unit, weights, issues, onChange, onWeightsChange }: {
  variants: VariantInput[]; prices: Record<string, string>; persistedIds: string[]
  unit: Unit | null
  onChange: (variants: VariantInput[], prices: Record<string, string>) => void
  weights: Record<string,string>; issues: FieldIssues
  onWeightsChange: (values: Record<string,string>) => void
}) {
  const [pieceId] = useState(() => crypto.randomUUID()), [error, setError] = useState('')
  const inputs = useRef(new Map<string, HTMLInputElement>()), focusNew = useRef<string | null>(null), prefix = useId()
  // A virtual 1-piece row does not change a legacy product merely by opening it.
  const piece: VariantInput = { id: pieceId, name: '1 шт.', unit: 'pcs', amount: 1, priceMinor: 0, available: true, displayOrder: 0 }
  const rows = unit === 'pcs' && !matchingVariant(variants, piece) ? [piece, ...variants] : variants
  useEffect(() => { if (focusNew.current) { inputs.current.get(focusNew.current)?.focus(); focusNew.current = null } }, [variants])
  function update(row: VariantInput, patch: Partial<VariantInput>, values = prices) {
    const present = variants.some(v => v.id === row.id)
    onChange(present ? variants.map(v => v.id === row.id ? { ...v, ...patch } : v) : [{ ...row, ...patch }, ...variants], values)
  }
  function remove(row: VariantInput) {
    const values = { ...prices }; delete values[row.id]
    onChange(variants.filter(v => v.id !== row.id), values)
    const next = { ...weights }; delete next[row.id]; onWeightsChange(next); setError('')
  }
  function add(amount: number) {
    const found = matchingVariant(variants, { amount, unit: 'g' })
    if (found) { remove(found); return }
    if (variants.length >= 50) { setError('Допустимо до 50 фасовок.'); return }
    const id = crypto.randomUUID()
    if (!amount) focusNew.current = id
    if (!amount) onWeightsChange({ ...weights, [id]: '' })
    onChange([...variants, { id, name: amount ? `${amount} г` : 'Своя фасовка', unit: 'g', amount: amount || Number.NaN, priceMinor: 0, available: true, displayOrder: variants.length }], { ...prices, [id]: '' }); setError('')
  }
  return <fieldset className="admin-variants">
    <legend>{unit === 'pcs' ? 'Цена и наличие' : 'Фасовки и цены'}</legend>
    {unit === 'g' && <>
      <div className="admin-variant-presets" aria-label="Быстрые фасовки">{quickAmounts.map(amount => <button type="button" key={amount} aria-pressed={Boolean(matchingVariant(variants, { amount, unit: 'g' }))} onClick={() => add(amount)}>{amount} г</button>)}</div>
      <button className="admin-custom-toggle" type="button" onClick={() => add(0)}>＋ Своя фасовка</button>
    </>}
    {error && <p role="alert" className="admin-variant-feedback">{error}</p>}
    {!rows.length && <p className="helper">{unit ? 'Выберите фасовку или добавьте свою.' : 'Выберите единицу измерения.'}</p>}
    {unit === 'pcs' && variants.some(row => row.unit !== 'pcs' || row.amount !== 1) && <p className="helper">Сохранённые нестандартные варианты показаны ниже. Их цены и история сохраняются; убрать вариант можно крестиком и сохранением карточки.</p>}
    <div className="admin-variant-list">{rows.map(row => {
      const label = row.unit === 'g' && !row.amount ? 'Своя фасовка' : variantLabel(row), issue = issues[weightKey(row.id)], issueId = `${prefix}-${row.id}`
      return <div className="admin-variant" key={row.id} data-variant-id={row.id}>
        {row.unit === 'g' ? <label className="admin-variant-size"><span className="visually-hidden">Вес — {label}</span><span className="admin-weight-input"><input type="text" inputMode="decimal" enterKeyHint="done" maxLength={13} aria-label={`Вес — ${label}`} aria-invalid={Boolean(issue)} aria-describedby={issue ? issueId : undefined} data-validation-key={weightKey(row.id)}
          value={weights[row.id] ?? String(row.amount || '').replace('.', ',')} placeholder="Вес" ref={node => { if (node) inputs.current.set(row.id, node); else inputs.current.delete(row.id) }}
          onChange={event => {
            const raw = event.target.value; onWeightsChange({ ...weights, [row.id]: raw })
            let amount = Number.NaN
            try { amount = parseVariantSize(raw, 'g').amount } catch { /* Keep invalid input visible; saving is blocked. */ }
            update(row, { amount, name: amount === row.amount ? row.name : amount ? `${amount} г` : 'Своя фасовка' })
          }} /><span>г</span><FieldDone label={`вес ${label}`} /></span></label> : <strong className="admin-variant-size">{row.amount === 1 ? 'За 1 шт.' : label}</strong>}
        <label className="admin-variant-price"><input type="text" inputMode="decimal" enterKeyHint="done" maxLength={18} data-validation-key={priceKey(row.id)} aria-invalid={Boolean(issues[priceKey(row.id)])} aria-describedby={issues[priceKey(row.id)] ? `${issueId}-price` : undefined} aria-label={`Цена BYN — ${label}`} value={prices[row.id] ?? ''} placeholder="0,00" onChange={event => update(row, {}, { ...prices, [row.id]: event.target.value })} /><span>BYN</span><FieldDone label={`цена ${label}`} /></label>
        <label className="admin-check admin-variant-availability"><input type="checkbox" checked={row.available} aria-label={`В наличии — ${label}`} onChange={event => update(row, { available: event.target.checked })} /></label>
        {!(unit === 'pcs' && row.unit === 'pcs' && row.amount === 1) && <button type="button" className="button-danger admin-variant-remove" aria-label={`Удалить фасовку ${label}`} onClick={() => remove(row)}>×</button>}
        {issues[priceKey(row.id)] && <span id={`${issueId}-price`} className="admin-variant-feedback" role="alert">{issues[priceKey(row.id)]}</span>}
        {issue && <span id={issueId} className="admin-variant-feedback" role="alert">{issue}</span>}
      </div>
    })}</div>
  </fieldset>
}
