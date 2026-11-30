/**
 * Campinity's daily greeting.
 *
 *  - The greeting day ("cycle") starts at 6:00 AM in the DEVICE's local time.
 *  - The FIRST app opening of a cycle says "Good Morning ☀️" — even if that
 *    first opening is at 11 PM. (Intentional: a Campinity personality detail.)
 *  - Every later opening in the same cycle gets a friendly "welcome back".
 *  - An opening before 6:00 AM belongs to the PREVIOUS cycle (the one that
 *    started at 6:00 AM yesterday), so it never uses up today's Good Morning.
 *
 * What counts as an "opening" (appOpenings.js): a fresh app start (cold start
 * / page load), or coming back after the app was in the background for a long
 * while (RESUME_AS_NEW_OPENING_MS). Tab switches, re-renders, React remounts,
 * StrictMode double effects and short background trips are NOT openings.
 *
 * State lives ONLY on this device, per signed-in user:
 *   localStorage["campinity:greeting:v1:<uid>"] = { cycle: "YYYY-MM-DD", opens: n }
 * No Firestore, no backend call. The `campinity:` prefix makes it account-
 * scoped data (auth/utils/accountLocalData.js): cleared on sign-out and on an
 * account switch, like every other per-account key — so one account's state
 * never shows up for another, and nothing about an account outlives its
 * sign-out on a shared phone.
 */
export const CYCLE_START_HOUR = 6
export const GOOD_MORNING = 'Good Morning ☀️'
export const WELCOME_BACK = Object.freeze(['Hello again!', "Hey, you're back!", 'Welcome back!'])

const KEY_PREFIX = 'campinity:greeting:v1:'
export const greetingKey = (uid) => `${KEY_PREFIX}${uid}`

const pad = (n) => String(n).padStart(2, '0')
const toDate = (now) => (now instanceof Date ? now : new Date(typeof now === 'number' ? now : Date.now()))

/**
 * The cycle an instant belongs to, as the local calendar date on which that
 * cycle started ("YYYY-MM-DD"). Wall-clock based (not "now − 6 h"), so it
 * stays right on daylight-saving days and follows the device's time zone.
 */
export function cycleIdOf(now) {
  const d = toDate(now)
  const start = d.getHours() < CYCLE_START_HOUR ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1) : d
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`
}

function readState(storage, uid) {
  try {
    const v = JSON.parse(storage.getItem(greetingKey(uid)) || 'null')
    return v && typeof v.cycle === 'string' && Number.isInteger(v.opens) && v.opens >= 0 ? v : null
  } catch {
    return null
  }
}

/**
 * Records ONE opening for `uid` at `now` and returns its greeting.
 * Pure apart from `storage` (injectable; defaults to localStorage). If storage
 * is unavailable, it still answers (Good Morning) without throwing.
 * Returns { text, kind: 'morning' | 'again', cycle, opens }.
 */
export function recordOpening({ uid, now = new Date(), storage = safeLocalStorage() }) {
  const cycle = cycleIdOf(now)
  const prev = storage ? readState(storage, uid) : null
  const opens = (prev && prev.cycle === cycle ? prev.opens : 0) + 1
  if (storage) {
    try {
      storage.setItem(greetingKey(uid), JSON.stringify({ cycle, opens }))
    } catch {
      // storage full / blocked: the greeting still works for this opening
    }
  }
  return opens === 1
    ? { text: GOOD_MORNING, kind: 'morning', cycle, opens }
    : { text: WELCOME_BACK[(opens - 2) % WELCOME_BACK.length], kind: 'again', cycle, opens }
}

function safeLocalStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

/**
 * One greeting per (user, opening). React may render, remount or (StrictMode)
 * run effects twice for the same opening — every call for the same pair gets
 * the SAME answer and the opening is counted once.
 */
const resolved = new Map()
export function greetingFor({ uid, openingId, now, storage } = {}) {
  if (!uid || openingId == null) return null
  const k = `${uid}\u0000${openingId}`
  if (!resolved.has(k)) resolved.set(k, recordOpening({ uid, now, storage }))
  return resolved.get(k)
}

/** Tests only. */
export function __resetGreetingMemo() {
  resolved.clear()
}
