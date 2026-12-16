import { AccessFailure, request } from './admin-api.ts'
import { telegramLoginData } from '../platform/telegram/auth.ts'
import type { AdminSessionView } from '../domain/admin.ts'
export type ProfileAccess = { state: 'authorized'; session: AdminSessionView } | { state: 'eligible' | 'login' | 'unavailable'; session: null }
let preload: { started: number; pending: boolean; result: Promise<ProfileAccess> } | null = null
export async function loadProfileAccess(): Promise<ProfileAccess> {
  try {
    const initData = telegramLoginData()
    if (initData) {
      const access = await request<{ state: string; session?: AdminSessionView }>('auth/access', { initData }, undefined, undefined, 5000)
      if (access.state === 'authorized' && access.session?.admin?.role === 'owner') return { state: 'authorized', session: access.session }
      return { state: access.state === 'eligible' ? 'eligible' : 'login', session: null }
    }
    const session = await request<AdminSessionView>('session', undefined, undefined, undefined, 5000)
    return session.admin?.role === 'owner' ? { state: 'authorized', session } : { state: 'login', session: null }
  } catch (error) { return { state: error instanceof AccessFailure && [401,403].includes(error.status) ? 'login' : 'unavailable', session: null } }
}
/** Coalesce only an in-flight server check. Never reuse completed permission decisions. */
export function preloadProfileAccess() {
  if (preload?.pending && Date.now() - preload.started < 10000) return preload.result
  const value = { started: Date.now(), pending: true, result: loadProfileAccess() }; preload = value
  void value.result.then(() => { value.pending = false }, () => { value.pending = false })
  return value.result
}
export function takeProfileAccess() { return preloadProfileAccess() }
