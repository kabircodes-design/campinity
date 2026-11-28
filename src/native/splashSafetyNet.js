import { Capacitor } from '@capacitor/core'

/**
 * Native splash safety net (found on a Galaxy A15, 2026-11-28).
 *
 * The splash is normally hidden by RootRoute once auth has resolved
 * (ProtectedRoute.jsx). On the first launch right after an in-place app
 * update, that single hide() raced the native splash still appearing and was
 * lost: the app was fully usable underneath, but the user saw only the logo
 * indefinitely. hide() is idempotent, so we simply make sure it happens:
 * a few delayed retries after start, and on every resume. The normal timing
 * (no flash of the loader on a quick start) is unchanged.
 */
export const SPLASH_RETRY_DELAYS_MS = [2500, 6000, 12000]

export function installSplashSafetyNet({ delays = SPLASH_RETRY_DELAYS_MS, loadSplash, loadApp } = {}) {
  if (!Capacitor.isNativePlatform()) return () => {}
  const timers = []
  let resumeHandle = null
  let stopped = false
  // Wrap plugin proxies in an object: a Capacitor proxy must never be a promise's
  // resolved value (resolution probes ".then", which Capacitor treats as a native
  // call -> "SplashScreen.then() is not implemented on android"; found on the A15).
  const getSplash = loadSplash || (() => import('@capacitor/splash-screen').then((m) => ({ plugin: m.SplashScreen })))
  const getApp = loadApp || (() => import('@capacitor/app').then((m) => ({ plugin: m.App })))
  const hide = () => {
    getSplash().then(({ plugin }) => plugin.hide({ fadeOutDuration: 200 })).catch(() => {})
  }
  for (const d of delays) timers.push(setTimeout(hide, d))
  getApp()
    .then(({ plugin }) => plugin.addListener('resume', hide))
    .then((h) => {
      if (stopped) h?.remove?.()
      else resumeHandle = h
    })
    .catch(() => {})
  return () => {
    stopped = true
    timers.forEach(clearTimeout)
    resumeHandle?.remove?.()
  }
}
