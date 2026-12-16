import { createHash, createHmac } from 'node:crypto'
import { AdminError, equal } from './security.ts'

/** Проверяет HMAC и свежесть. Ни username, ни initDataUnsafe в результате нет. */
export function verifyTelegramInitData(raw: unknown, botToken: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  const deny = () => new AdminError(401, 'TELEGRAM_AUTH_DENIED')
  if (typeof raw !== 'string' || !raw || raw.length > 8192) throw deny()
  const params = new URLSearchParams(raw), keys = [...params.keys()]
  if (new Set(keys).size !== keys.length || keys.some((key) => !/^[a-z_]+$/.test(key))) throw deny()
  const hash = params.get('hash'), date = params.get('auth_date')
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash) || !date || !/^\d{1,12}$/.test(date)) throw deny()
  const age = nowSeconds - Number(date)
  if (age > 300 || age < -30) throw deny()
  params.delete('hash')
  const canonical = [...params.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => `${key}=${value}`).join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest()
  const expected = createHmac('sha256', secret).update(canonical).digest('hex')
  if (!equal(hash.toLowerCase(), expected)) throw deny()
  let user: unknown
  try { user = JSON.parse(params.get('user') ?? '') } catch { throw deny() }
  const id = typeof user === 'object' && user !== null && 'id' in user ? user.id : undefined
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw deny()
  return { telegramId: String(id), replayHash: createHash('sha256').update(canonical).update(hash.toLowerCase()).digest('hex') }
}
