import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'

export class AdminError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code }
}
export const sessionCookie = '__Host-teashop-admin'
export const challengeCookie = '__Host-teashop-login'
export function opaqueToken() { return randomBytes(32).toString('base64url') }
export function digest(secret: string, scope: string, value: string) { return createHmac('sha256', secret).update(`${scope}\0${value}`).digest('hex') }
export function equal(a: string, b: string) {
  const left = Buffer.from(a), right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
export function cookie(name: string, token: string, seconds: number) {
  return `${name}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`
}
export function readCookie(request: Request, name: string) {
  const matches = (request.headers.get('cookie') ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${name}=`))
  if (matches.length !== 1) return null
  const token = matches[0].slice(name.length + 1)
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null
}
export function assertOrigin(request: Request, origin: string) {
  if (request.headers.get('origin') !== origin || request.headers.get('x-admin-request') !== '1') throw new AdminError(403, 'ORIGIN_DENIED')
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') throw new AdminError(403, 'ORIGIN_DENIED')
}
/** Доверяем только заголовку платформы внутри Vercel, не пользовательским X-Forwarded-For/Real-IP. */
export function otpClientAddress(request: Request, trustedVercelProxy: boolean) {
  const address = request.headers.get('x-vercel-forwarded-for') ?? ''
  if (!trustedVercelProxy || !isIP(address)) throw new AdminError(503, 'OTP_PROVIDER_UNAVAILABLE')
  // Канонизация IPv6 не позволяет обходить лимит разными текстовыми записями одного адреса.
  return isIP(address) === 6 ? new URL(`https://[${address}]/`).hostname : address
}
export async function readBody(request: Request, maxBytes = 16384): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') throw new AdminError(415, 'JSON_REQUIRED')
  if (!request.body) throw new AdminError(400, 'INVALID_REQUEST')
  const reader = request.body.getReader(), chunks: Uint8Array[] = []
  let bytes = 0
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > maxBytes) { await reader.cancel(); throw new AdminError(413, 'REQUEST_TOO_LARGE') }
    chunks.push(chunk.value)
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error()
    return value as Record<string, unknown>
  } catch { throw new AdminError(400, 'INVALID_REQUEST') }
}
export function emailField(value: unknown) {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new AdminError(400, 'INVALID_REQUEST')
  return value.trim().toLowerCase()
}
