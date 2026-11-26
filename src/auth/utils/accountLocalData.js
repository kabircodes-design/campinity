/**
 * Account-scoped data this device keeps in local/session storage.
 *
 * Phase 3 (account isolation): EVERYTHING the app stores under a
 * `campinity:` / `campinity_` key belongs to the signed-in account and is
 * cleared on sign-out and on an account switch — an unsent post draft, search
 * history, recent emojis, the notification-prompt choice, profile layout,
 * onboarding/verification flags, a pending email change, resend cooldowns,
 * and any key added in the future. Only the explicit DEVICE-level allow-list
 * below survives: appearance/theme choices and the push device id (the push
 * registration itself is released on sign-out and re-owned on the server —
 * see deviceOwnership.js). An allow-list (instead of listing account keys)
 * means a new account-scoped key can never leak by being forgotten here.
 *
 * syncAccountLocalData(uid) is called on every auth state change:
 *  - signed out (incl. Firebase signing a deleted/disabled account out
 *    when its token can no longer refresh) -> clear;
 *  - a DIFFERENT account signs in than the one recorded last -> clear;
 *  - the same account, or the first run of this code for an existing
 *    user (nothing recorded yet) -> keep everything.
 * Firestore keeps no on-disk cache in this app (memory cache only).
 */
const OWNER_KEY = 'campinity:lastAccountUid'

export const DEVICE_LEVEL_KEYS = Object.freeze([
  'campinity:appearanceMode',
  'campinity:theme',
  'campinity:themePack',
  'campinity:siteTheme',
  'campinity:deviceId'
])

const isAppKey = (k) => typeof k === 'string' && (k.startsWith('campinity:') || k.startsWith('campinity_'))

function clearAccountKeys(storage) {
  if (!storage) return
  const doomed = []
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i)
    if (isAppKey(k) && !DEVICE_LEVEL_KEYS.includes(k)) doomed.push(k)
  }
  doomed.forEach((k) => storage.removeItem(k))
}

export function clearAccountLocalData() {
  try {
    clearAccountKeys(window.localStorage)
  } catch {
    // storage unavailable (private mode / blocked) — nothing to clear
  }
  try {
    clearAccountKeys(window.sessionStorage)
  } catch {
    // ignore
  }
}

export function syncAccountLocalData(uid) {
  let last = null
  try {
    last = window.localStorage.getItem(OWNER_KEY)
  } catch {
    return
  }
  if (!uid) {
    clearAccountLocalData()
    try {
      window.localStorage.removeItem(OWNER_KEY)
    } catch {
      // ignore
    }
    return
  }
  if (last && last !== uid) clearAccountLocalData()
  try {
    window.localStorage.setItem(OWNER_KEY, uid)
  } catch {
    // ignore
  }
}
