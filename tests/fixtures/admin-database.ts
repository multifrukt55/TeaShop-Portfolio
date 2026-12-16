import { catalogDatabaseError } from '../../server/admin/catalog.ts'
import { PGlite } from '@electric-sql/pglite'
import { readFile, readdir } from 'node:fs/promises'
import type { AdminRepository, SessionInfo } from '../../server/admin/repository.ts'

/** Реальный локальный PostgreSQL WASM; минимальный auth.users имитирует только системную таблицу Supabase. */
export async function adminDatabase(options: { throughVersion?: string; media?: boolean; dataDir?: string } = {}) {
  const db = new PGlite(options.dataDir)
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    create schema auth; create table auth.users (id uuid primary key);`)
  const folder = new URL('../../supabase/migrations/', import.meta.url)
  for (const file of (await readdir(folder)).filter((name) => name.endsWith('.sql')).sort()) {
    if (file.split('_')[0] <= (options.throughVersion ?? (options.media ? '99999999999999' : '20261028211249'))) await db.exec(await readFile(new URL(file, folder), 'utf8'))
  }
  async function rpc<T>(name: string, values: unknown[]): Promise<T> {
    // Имена только из литералов ниже, значения всегда параметры SQL.
    const result = await db.query<{ value: T }>(`select public.${name}(${values.map((_, i) => `$${i+1}`).join(',')}) as value`, values)
    return result.rows[0].value
  }
  const repository: AdminRepository = {
    catalog: {
      async read(hash, query) { try { return await rpc('teashop_admin_catalog_read', [hash,query]) } catch (error) { catalogDatabaseError(error as Error) } },
      async save(hash, kind, command) { try { return await rpc('teashop_admin_catalog_save', [hash,kind,command]) } catch (error) { catalogDatabaseError(error as Error) } },
    },
    session: (hash) => rpc<SessionInfo | null>('teashop_admin_session_get', [hash]),
    telegramOwner: (id) => rpc('teashop_admin_telegram_owner', [id]),
    telegram: (id, replay, hash) => rpc('teashop_admin_telegram_login', [id, replay, hash]),
    rate: (key, limit, seconds) => rpc('teashop_admin_rate_limit', [key, limit, seconds]),
    challenge: (hash, emailHash) => rpc('teashop_admin_challenge_create', [hash, emailHash]),
    attempt: (hash, emailHash) => rpc('teashop_admin_challenge_attempt', [hash, emailHash]),
    browser: (challenge, emailHash, userId, hash) => rpc('teashop_admin_browser_login', [challenge, emailHash, userId, hash]),
    logout: (hash) => rpc('teashop_admin_logout', [hash]),
  }
  return { db, rpc, repository }
}
