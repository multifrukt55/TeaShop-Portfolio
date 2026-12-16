import { createClient } from '@supabase/supabase-js'
import type { AdminSessionView } from '../../src/domain/admin.ts'
import type { AdminConfig } from './config.ts'
import { AdminError } from './security.ts'
import { catalogDatabaseError, type CatalogRepository } from './catalog.ts'
import type { MediaRepository } from './media.ts'
import { supabaseMediaStore } from './media-store.ts'

export type SessionInfo = Omit<AdminSessionView, 'csrfToken'>
export interface AdminRepository {
  catalog?: CatalogRepository
  media?: MediaRepository
  session(hash: string): Promise<SessionInfo | null>
  telegramOwner(id: string): Promise<boolean>
  telegram(id: string, replay: string, hash: string): Promise<SessionInfo | { error: 'REPLAYED' } | null>
  rate(key: string, limit: number, seconds: number): Promise<boolean>
  challenge(hash: string, emailHash: string): Promise<void>
  attempt(hash: string, emailHash: string): Promise<boolean>
  browser(challenge: string, emailHash: string, userId: string, hash: string): Promise<SessionInfo | null>
  logout(hash: string): Promise<void>
}
export interface BrowserAuth {
  sendOtp(email: string): Promise<void>
  verifyOtp(email: string, code: string): Promise<string>
}
export function serverClients(config: AdminConfig) {
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url: RequestInfo | URL, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(5000) }) } }
  // Ни клиент, ни его секрет не импортируются frontend.
  const database = createClient(config.supabaseUrl, config.secretKey, options)
  const storage = createClient(config.supabaseUrl, config.secretKey, { ...options, global: { fetch: (url: RequestInfo | URL, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(30000) }) } })
  const auth = config.emailOtpEnabled && config.publishableKey ? createClient(config.supabaseUrl, config.publishableKey, options) : null
  async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await database.rpc(name, args)
    if (error) throw new AdminError(503, 'ADMIN_BACKEND_UNAVAILABLE')
    return data as T
  }
  const catalog: CatalogRepository = {
    async read(hash, query) {
      const { data, error } = await database.rpc('teashop_admin_catalog_read', { p_token_hash: hash, p_query: query })
      if (error) catalogDatabaseError(error)
      return data
    },
    async save(hash, kind, command) {
      const { data, error } = await database.rpc('teashop_admin_catalog_save', { p_token_hash: hash, p_kind: kind, p_command: command })
      if (error) catalogDatabaseError(error)
      return data
    },
  }
  const repository: AdminRepository = { catalog, media: {
    store: supabaseMediaStore(storage),
    async operation(hash, operation, payload) {
      const { data, error } = await database.rpc('teashop_admin_media', { p_token_hash: hash, p_operation: operation, p_payload: payload })
      if (error) catalogDatabaseError(error)
      return data
    },
  },
    session: (hash) => rpc('teashop_admin_session_get', { p_token_hash: hash }),
    telegramOwner: (id) => rpc('teashop_admin_telegram_owner', { p_telegram_id: id }),
    telegram: (id, replay, hash) => rpc('teashop_admin_telegram_login', { p_telegram_id: id, p_replay_hash: replay, p_token_hash: hash }),
    rate: (key, limit, seconds) => rpc('teashop_admin_rate_limit', { p_key: key, p_limit: limit, p_seconds: seconds }),
    challenge: (hash, emailHash) => rpc('teashop_admin_challenge_create', { p_token_hash: hash, p_email_hash: emailHash }),
    attempt: (hash, emailHash) => rpc('teashop_admin_challenge_attempt', { p_token_hash: hash, p_email_hash: emailHash }),
    browser: (challenge, emailHash, userId, hash) => rpc('teashop_admin_browser_login', { p_challenge_hash: challenge, p_email_hash: emailHash, p_auth_user_id: userId, p_token_hash: hash }),
    logout: (hash) => rpc('teashop_admin_logout', { p_token_hash: hash }),
  }
  const browserAuth: BrowserAuth = {
    async sendOtp(email) {
      if (!auth) throw new AdminError(403, 'BROWSER_AUTH_DISABLED')
      const { error } = await auth.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
      // При отключённой регистрации неизвестный адрес не раскрываем. Остальные отказы не считаем отправкой.
      if (!(error?.status === 422 && error.code === 'otp_disabled')) checkProviderError(error)
    },
    async verifyOtp(email, token) {
      if (!auth) throw new AdminError(403, 'BROWSER_AUTH_DISABLED')
      const { data, error } = await auth.auth.verifyOtp({ email, token, type: 'email' })
      checkProviderError(error, true)
      if (!data.session) throw new AdminError(401, 'BROWSER_AUTH_DENIED')
      // Проверка провайдером, не декодирование клиентских claims/user_metadata.
      const verified = await auth.auth.getUser(data.session.access_token)
      checkProviderError(verified.error, true)
      if (verified.error || !verified.data.user?.email_confirmed_at || verified.data.user.email?.toLowerCase() !== email) throw new AdminError(401, 'BROWSER_AUTH_DENIED')
      return verified.data.user.id
    },
  }
  return { repository, browserAuth }
}

function checkProviderError(error: { status?: number } | null, verifying = false) {
  if (!error) return
  if (error.status === 429) throw new AdminError(429, 'AUTH_RATE_LIMITED')
  if (verifying && error.status && [400, 401, 403, 422].includes(error.status)) throw new AdminError(401, 'BROWSER_AUTH_DENIED')
  throw new AdminError(503, 'OTP_PROVIDER_UNAVAILABLE')
}
