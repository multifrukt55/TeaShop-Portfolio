import { deadline } from './admin-request-deadline.ts'
export class AccessFailure extends Error {
  readonly status: number
  constructor(status: number, code: string) { super(code); this.status = status }
}
export async function request<T>(path: string, body?: unknown, csrf?: string, signal?: AbortSignal, timeout = 15000, onResponse?: (status: number) => void): Promise<T> {
  return deadline(async boundedSignal => {
  const response = await fetch(`/api/admin/${path}`, { method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin', cache: 'no-store', signal: boundedSignal,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json', 'X-Admin-Request': '1', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) })
  onResponse?.(response.status)
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new AccessFailure(response.status, data?.error?.code ?? 'ADMIN_BACKEND_UNAVAILABLE')
  return data as T
  }, signal ?? new AbortController().signal, timeout)
}
