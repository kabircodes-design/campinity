import { buildCrashReport } from './scrub.js'

/**
 * Client crash reporting (web + the Android WebView) — PREPARED, OFF BY
 * DEFAULT. It reports only when the build sets VITE_CRASH_REPORTING=on, which
 * happens only after the owner approves activation and the Privacy Policy is
 * updated (docs/CRASH_REPORTING_PLAN.md). Native Android crashes are a
 * separate path (Firebase Crashlytics, also gated off).
 *
 * - Uncaught errors, unhandled promise rejections and React render errors.
 * - Reports are scrubbed (scrub.js) and capped: at most MAX_PER_SESSION per
 *   app session, and each distinct error at most once.
 * - Reporting can never crash the app or block anything: every failure is
 *   swallowed. Offline: dropped, never queued with user data.
 */
export const MAX_PER_SESSION = 15

let state = null

/** Pure helper (tests): is reporting switched on for this build? */
export function crashReportingEnabled(env = (typeof import.meta !== 'undefined' && import.meta.env) || {}) {
  return env.VITE_CRASH_REPORTING === 'on'
}

const fingerprint = (r) => `${r.kind}|${r.name}|${r.message}|${r.stack[0] || ''}`

/**
 * @param {{ enabled?: boolean, send?: (report) => Promise<any>, platform?: string, appVersion?: string }} opts
 * `send` defaults to the reportClientError callable (not deployed until activation).
 */
export function initCrashReporting({ enabled = crashReportingEnabled(), send, platform, appVersion } = {}) {
  if (state) return state.stop
  const sendFn = send || defaultSend
  state = { enabled: Boolean(enabled), sent: 0, seen: new Set(), send: sendFn, platform: platform || detectPlatform(), appVersion: appVersion || detectVersion(), stop: () => { state = null } }
  if (!state.enabled || typeof window === 'undefined') return state.stop
  const onError = (event) => reportError(event && event.error ? event.error : new Error(event && event.message ? event.message : 'Script error'), { kind: 'error' })
  const onRejection = (event) => reportError(event ? event.reason : null, { kind: 'unhandledrejection' })
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
  state.stop = () => {
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
    state = null
  }
  return state.stop
}

/** Report one error (no-op when reporting is off). Never throws. */
export function reportError(error, { kind = 'error' } = {}) {
  try {
    if (!state || !state.enabled || state.sent >= MAX_PER_SESSION) return false
    const report = buildCrashReport(error, { kind, pathname: typeof location !== 'undefined' ? location.pathname : '/', platform: state.platform, appVersion: state.appVersion })
    const fp = fingerprint(report)
    if (state.seen.has(fp)) return false
    state.seen.add(fp)
    state.sent += 1
    Promise.resolve()
      .then(() => state && state.send(report))
      .catch(() => {})
    return true
  } catch {
    return false
  }
}

function detectPlatform() {
  try {
    return typeof window !== 'undefined' && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'android' : 'web'
  } catch {
    return 'web'
  }
}
function detectVersion() {
  try {
    // eslint-disable-next-line no-undef
    return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0'
  } catch {
    return '0'
  }
}
async function defaultSend(report) {
  const [{ getFunctions, httpsCallable }] = await Promise.all([import('firebase/functions'), import('../firebase/firebase.js')])
  return httpsCallable(getFunctions(), 'reportClientError')(report)
}
