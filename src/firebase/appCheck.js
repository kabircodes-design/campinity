import { Capacitor } from '@capacitor/core'

/**
 * Firebase App Check — proves requests come from the real Campinity app.
 *
 * Rollout (see docs/APP_CHECK_ROLLOUT.md): 1) register providers and ship
 * this client (monitoring only), 2) watch the "verified requests" metrics,
 * 3) only then enforce for Firestore / Storage (console) and Functions
 * (APP_CHECK_ENFORCE=true). Nothing here enforces anything.
 *
 * - Web: reCAPTCHA Enterprise, enabled only when
 *   VITE_APPCHECK_RECAPTCHA_SITE_KEY is set (no key = App Check off).
 * - Android (Capacitor): needs the native Play Integrity provider
 *   (@capacitor-firebase/app-check); web reCAPTCHA is not used inside the
 *   app's WebView, so native builds skip this until that plugin is added.
 * - Local development: a debug token when VITE_APPCHECK_DEBUG=true.
 */
export async function setupAppCheck(app) {
  const siteKey = import.meta.env.VITE_APPCHECK_RECAPTCHA_SITE_KEY
  if (import.meta.env.DEV && import.meta.env.VITE_APPCHECK_DEBUG === 'true') {
    // eslint-disable-next-line no-restricted-globals
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = true
  }
  if (!siteKey || Capacitor.isNativePlatform()) return null
  const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await import('firebase/app-check')
  return initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true })
}
