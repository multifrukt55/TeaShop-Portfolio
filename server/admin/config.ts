export const teaShopProjectRef = 'portfolio-example'
export interface AdminConfig {
  origin: string; supabaseUrl: string; secretKey: string; publishableKey: string | null; emailOtpEnabled: boolean; sessionSecret: string; botToken: string | null; trustedVercelProxy: boolean
}
/** Без включения и проверки целевого проекта ни одного запроса к БД. */
export function readAdminConfig(env: NodeJS.ProcessEnv): AdminConfig | null {
  if (env.ADMIN_AUTH_ENABLED !== 'true' || env.VERCEL_ENV === 'production') return null
  if (!['preview', 'development'].includes(env.ADMIN_DEPLOYMENT_ENV ?? '')) return null
  const { ADMIN_APP_ORIGIN: origin, SUPABASE_URL: supabaseUrl, SUPABASE_SECRET_KEY: secretKey,
    SUPABASE_PUBLISHABLE_KEY: publishableKey, ADMIN_SESSION_SECRET: sessionSecret } = env
  if (env.SUPABASE_PROJECT_REF !== teaShopProjectRef || supabaseUrl !== `https://${teaShopProjectRef}.supabase.co`) return null
  const emailOtpEnabled = env.ADMIN_EMAIL_OTP_ENABLED === 'true'
  if (!origin || !secretKey || (emailOtpEnabled && !publishableKey) || !sessionSecret || !/^[a-f0-9]{64}$/i.test(sessionSecret)) return null
  try { const url = new URL(origin); if (url.origin !== origin || url.protocol !== 'https:') return null } catch { return null }
  return { origin, supabaseUrl, secretKey, publishableKey: publishableKey || null, emailOtpEnabled, sessionSecret, botToken: env.TELEGRAM_BOT_TOKEN || null, trustedVercelProxy: env.VERCEL === '1' }
}
