import { useEffect, useState } from 'react'

/**
 * Truthful connectivity messages (fix for the false "Check your internet
 * connection" seen on a Galaxy A15 with working Wi-Fi).
 *
 * Root cause: every failure to reach Firebase (Auth, Firestore, Functions)
 * was reported as "no internet", even when the DEVICE was online and only
 * the Campinity backend was unreachable — e.g. the emulator-backed debug
 * build with its local emulators stopped / adb reverse gone, a backend
 * outage, or a timeout. Those cases now say Campinity is temporarily
 * unavailable; "check your internet" is reserved for a device that is
 * actually offline (navigator.onLine === false, which Android WebView ties
 * to the system's network state).
 *
 * kinds:
 *  - 'offline'      — the device has no network.
 *  - 'unavailable'  — the device is online but the service didn't answer.
 */
export const CONNECTIVITY_MESSAGES = Object.freeze({
  offline: "You're offline. Check your internet connection and try again.",
  unavailable: 'Campinity is temporarily unavailable. Please try again.'
})

/**
 * A LOCAL TEST BUILD (built with the Firebase emulators — the same condition
 * firebase.js uses to connect to them; never true in a production build, where
 * `import.meta.env.DEV` is false). Such a copy can only reach the emulators on
 * the developer's computer, so when it's installed on a phone and used on its
 * own it can never connect — which looked like a Campinity outage on the
 * Galaxy A15. Say what it is instead of letting it pass for the real app.
 */
export function isLocalTestBuild(env = import.meta.env) {
  return Boolean(env && env.DEV && env.VITE_USE_FIREBASE_EMULATORS === 'true')
}
export const TEST_BUILD_HINT =
  "This is a test build of Campinity that only works with the developer's local test servers, and they aren't reachable right now. Install the regular Campinity app to use Campinity normally."

export function isDeviceOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

const NETWORK_CODES = new Set([
  'auth/network-request-failed',
  'auth/timeout',
  'unavailable', // Firestore
  'deadline-exceeded', // Firestore
  'functions/unavailable',
  'functions/deadline-exceeded',
  'storage/retry-limit-exceeded'
])

/** True for errors that mean "the request never got a real answer". */
export function isNetworkFailure(err) {
  const code = String(err?.code || '')
  if (NETWORK_CODES.has(code)) return !(code === 'functions/unavailable' && err?.details?.reason)
  return /network|failed to fetch|load failed|timeout|client is offline|ERR_CONNECTION|ECONNREFUSED/i.test(String(err?.message || ''))
}

/**
 * 'offline' | 'unavailable' | null (not a connectivity problem). A network
 * failure while the device is online is a SERVICE problem, not the user's.
 * `service` ('auth' | 'firestore' | 'functions' | 'storage') is kept for
 * diagnostics only — users see the same honest sentence.
 */
export function connectivityKind(err) {
  if (!isNetworkFailure(err)) return null
  return isDeviceOffline() ? 'offline' : 'unavailable'
}

export function connectivityMessage(err, env = import.meta.env) {
  const kind = connectivityKind(err)
  if (!kind) return null
  // A test build that can't reach its local servers says so (see isLocalTestBuild).
  return kind === 'unavailable' && isLocalTestBuild(env) ? `${CONNECTIVITY_MESSAGES.unavailable} ${TEST_BUILD_HINT}` : CONNECTIVITY_MESSAGES[kind]
}

/** Live device-connectivity flag (updates on the browser's online/offline events). */
export function useDeviceOnline() {
  const [online, setOnline] = useState(() => !isDeviceOffline())
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}
