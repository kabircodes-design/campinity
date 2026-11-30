/**
 * "App openings" for the daily greeting (dailyGreeting.js).
 *
 *  - Opening #1 is this JavaScript context: a cold start on Android (a new
 *    process/WebView), or a page load on the web.
 *  - A NEW opening also starts when the app comes back to the foreground
 *    after being hidden for at least RESUME_AS_NEW_OPENING_MS (30 minutes):
 *    Android often keeps the process alive for hours, and coming back after a
 *    long break is a fresh "opening" for the user. A quick trip to another app,
 *    Recents, the notification shade or a phone call is NOT.
 *  - Switching tabs inside the app never changes anything here.
 *
 * Uses the page Visibility API, which the Android WebView drives from the
 * activity's pause/resume (the same signal useAuthUser.js already relies on).
 */
export const RESUME_AS_NEW_OPENING_MS = 30 * 60 * 1000

let openingId = 1
let hiddenAt = null
const listeners = new Set()
let installed = false

export function currentOpeningId() {
  return openingId
}

/** Called with document.visibilityState transitions (exported for tests). */
export function onVisibility(state, now = Date.now()) {
  if (state === 'hidden') {
    if (hiddenAt == null) hiddenAt = now
    return
  }
  if (state === 'visible') {
    const away = hiddenAt == null ? 0 : now - hiddenAt
    hiddenAt = null
    if (away >= RESUME_AS_NEW_OPENING_MS) {
      openingId += 1
      listeners.forEach((fn) => fn(openingId))
    }
  }
}

/** Subscribes to new openings; installs the single page listener on first use. */
export function subscribeOpenings(fn) {
  if (!installed && typeof document !== 'undefined') {
    installed = true
    document.addEventListener('visibilitychange', () => onVisibility(document.visibilityState))
  }
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Tests only. */
export function __resetOpenings() {
  openingId = 1
  hiddenAt = null
  listeners.clear()
}
