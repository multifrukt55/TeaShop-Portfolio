import { catalogRequest } from './catalog.ts'
import { mediaRequest } from './media.ts'
import { adminSections } from '../../src/domain/admin.ts'
import type { AdminConfig } from './config.ts'
import { readAdminConfig } from './config.ts'
import type { AdminRepository, BrowserAuth, SessionInfo } from './repository.ts'
import { serverClients } from './repository.ts'
import { AdminError, assertOrigin, challengeCookie, cookie, digest, emailField, equal, opaqueToken, otpClientAddress, readBody, readCookie, sessionCookie } from './security.ts'
import { verifyTelegramInitData } from './telegram.ts'

function response(value: unknown, status = 200, cookies: string[] = []) {
  const headers = new Headers({ 'Cache-Control': 'no-store, private', 'Vercel-CDN-Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
  cookies.forEach((value) => headers.append('Set-Cookie', value))
  return new Response(JSON.stringify(value), { status, headers })
}
/** Dependency injection только для тестов; сетевой endpoint всегда использует readAdminConfig. */
export function createAdminHandler(config: AdminConfig | null, repository?: AdminRepository, browserAuth?: BrowserAuth) {
  return async (request: Request): Promise<Response> => {
    try {
      const path = new URL(request.url).pathname.replace(/^\/api\/admin\/?/, '')
      // Публичны только два переключателя; ни ролей, ни ID, ни проверки владельца.
      if (request.method === 'GET' && path === 'auth/options') return response({ telegram: Boolean(config?.botToken), emailOtp: config?.emailOtpEnabled === true })
      if (!config || !repository || !browserAuth) throw new AdminError(503, 'ADMIN_NOT_CONFIGURED')
      if ((path === 'auth/browser/start' || path === 'auth/browser/verify') && !config.emailOtpEnabled) throw new AdminError(403, 'BROWSER_AUTH_DISABLED')
      const write = request.method !== 'GET' && request.method !== 'HEAD'
      if (write) assertOrigin(request, config.origin)
      const hash = (scope: string, value: string) => digest(config.sessionSecret, scope, value)
      const view = (info: SessionInfo, token: string) => ({ ...info, csrfToken: hash('csrf', token) })
      async function rate(scope: string, value: string, limit: number, seconds: number) {
        if (!await repository!.rate(hash(scope, value), limit, seconds)) throw new AdminError(429, 'AUTH_RATE_LIMITED')
      }
      function login(info: SessionInfo, token: string) {
        return response(view(info, token), 200, [cookie(sessionCookie, token, 28800), cookie(challengeCookie, '', 0)])
      }
      if (request.method === 'POST' && path === 'auth/access') {
        const body = await readBody(request), token = readCookie(request, sessionCookie)
        const info = token ? await repository.session(hash('session', token)) : null
        if (info?.admin.role === 'owner') return response({ state: 'authorized', session: view(info, token!) })
        if (!config.botToken) return response({ state: 'login' })
        const verified = verifyTelegramInitData(body.initData, config.botToken)
        const [, owner] = await Promise.all([rate('tg-probe', verified.telegramId, 10, 60), repository.telegramOwner(verified.telegramId)])
        return response({ state: owner ? 'eligible' : 'login' })
      }
      if (request.method === 'POST' && (path === 'auth/telegram' || path === 'auth/telegram/probe')) {
        if (!config.botToken) throw new AdminError(503, 'TELEGRAM_AUTH_NOT_CONFIGURED')
        const body = await readBody(request)
        const verified = verifyTelegramInitData(body.initData, config.botToken)
        if (path === 'auth/telegram/probe') {
          await rate('tg-probe', verified.telegramId, 10, 60)
          if (!await repository.telegramOwner(verified.telegramId)) throw new AdminError(403, 'OWNER_REQUIRED')
          return response({ eligible: true })
        }
        await rate('tg', verified.telegramId, 10, 60)
        const token = opaqueToken(), info = await repository.telegram(verified.telegramId, verified.replayHash, hash('session', token))
        if (!info) throw new AdminError(403, 'OWNER_REQUIRED')
        if ('error' in info) throw new AdminError(401, 'TELEGRAM_REPLAYED')
        return login(info, token)
      }
      if (request.method === 'POST' && path === 'auth/browser/start') {
        const body = await readBody(request), email = emailField(body.email)
        const address = otpClientAddress(request, config.trustedVercelProxy)
        await rate('otp-source', address, 5, 60)
        await rate('otp-start', `${address}\0${email}`, 1, 60)
        const token = opaqueToken()
        await browserAuth.sendOtp(email)
        await repository.challenge(hash('challenge', token), hash('email', email))
        return response({ accepted: true }, 200, [cookie(challengeCookie, token, 600)])
      }
      if (request.method === 'POST' && path === 'auth/browser/verify') {
        const body = await readBody(request), email = emailField(body.email)
        if (typeof body.code !== 'string' || !/^\d{6,10}$/.test(body.code)) throw new AdminError(400, 'INVALID_REQUEST')
        const challenge = readCookie(request, challengeCookie)
        if (!challenge) throw new AdminError(401, 'BROWSER_AUTH_DENIED')
        await rate('otp-verify-source', otpClientAddress(request, config.trustedVercelProxy), 30, 600)
        const challengeHash = hash('challenge', challenge), emailHash = hash('email', email)
        if (!await repository.attempt(challengeHash, emailHash)) throw new AdminError(401, 'BROWSER_AUTH_DENIED')
        const userId = await browserAuth.verifyOtp(email, body.code)
        const token = opaqueToken(), info = await repository.browser(challengeHash, emailHash, userId, hash('session', token))
        if (!info) throw new AdminError(403, 'OWNER_REQUIRED')
        return login(info, token)
      }
      const token = readCookie(request, sessionCookie)
      const info = token ? await repository.session(hash('session', token)) : null
      if (!info || info.admin.role !== 'owner') throw new AdminError(401, 'ADMIN_SESSION_REQUIRED')
      if (write && !equal(request.headers.get('x-csrf-token') ?? '', hash('csrf', token!))) throw new AdminError(403, 'CSRF_DENIED')
      if (request.method === 'GET' && path === 'session') return response(view(info, token!))
      if (request.method === 'POST' && path === 'logout') {
        await repository.logout(hash('session', token!))
        return response({ signedOut: true }, 200, [cookie(sessionCookie, '', 0), cookie(challengeCookie, '', 0)])
      }
      if (repository.media) {
        if (request.method === 'POST' && path.startsWith('images/')) await rate('media-write', token!, 30, 60)
        const media = await mediaRequest(request, path, hash('session', token!), repository.media)
        if (media !== undefined) return media instanceof Response ? media : response(media)
      }
      if (request.method === 'GET' && path === 'capabilities') return response({ sections: adminSections, writesEnabled: true, realOrdersEnabled: false, imagesEnabled: Boolean(repository.media) })
      if (repository.catalog) {
        const result = await catalogRequest(request, path, hash('session', token!), repository.catalog)
        if (result !== undefined) return response(result)
      }
      const resource = path.split('/')[0]
      if (['products','variants','categories','locations','images','image-versions','news','orders','order-items','settings','admins','sessions','audit'].includes(resource)) throw new AdminError(501, 'ADMIN_OPERATION_NOT_IMPLEMENTED')
      throw new AdminError(404, 'ADMIN_ENDPOINT_NOT_FOUND')
    } catch (error) {
      const failure = error instanceof AdminError ? error : new AdminError(503, 'ADMIN_BACKEND_UNAVAILABLE')
      // Не возвращаем исключения SDK, initData, cookies, токены или адреса.
      const result = response({ error: { code: failure.code } }, failure.status)
      if (failure.status === 429 || failure.code === 'OTP_PROVIDER_UNAVAILABLE') result.headers.set('Retry-After', '60')
      return result
    }
  }
}
export async function handleAdminRequest(request: Request) {
  const config = readAdminConfig(process.env)
  if (!config) return createAdminHandler(null)(request)
  try {
    const clients = serverClients(config)
    return await createAdminHandler(config, clients.repository, clients.browserAuth)(request)
  } catch { return response({ error: { code: 'ADMIN_BACKEND_UNAVAILABLE' } }, 503) }
}
