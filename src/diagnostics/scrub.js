/**
 * Crash-report scrubbing — PREPARED FOR LAUNCH, reporting itself is OFF until
 * activated (docs/CRASH_REPORTING_PLAN.md).
 *
 * A crash report must never carry: passwords, auth/ID tokens, API keys,
 * email links (oobCode), Storage download tokens, private-media tokens,
 * message text, verification documents, email addresses or phone numbers.
 * Reports are built ONLY from: error name, a scrubbed message, a scrubbed
 * stack (file:line:col, no query strings), a route TEMPLATE (ids replaced),
 * platform, app version and a timestamp. Never user ids, never request or
 * response bodies, never error.customData / error.details.
 *
 * The server (functions/functions/clientErrors.js) scrubs again — the client
 * is never trusted to have done it.
 */
export const MAX_MESSAGE = 300
export const MAX_STACK_FRAMES = 15
export const MAX_FRAME = 200

const PATTERNS = [
  // JWTs (Firebase ID tokens, App Check tokens): three base64url parts
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[token]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token]'],
  // Google API keys
  [/\bAIza[0-9A-Za-z_-]{20,}/g, '[api-key]'],
  // sensitive query / fragment parameters anywhere in a string
  [/([?&#](?:token|access_token|id_token|refresh_token|oobCode|apiKey|key|code|password|pwd|t|sig|signature)=)[^&#\s"']+/gi, '$1[redacted]'],
  // email addresses
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  // long digit runs: phone numbers, card-like or id numbers
  [/\+?\d[\d\s-]{8,}\d/g, '[number]'],
  // Phase 2E: Firestore document paths in SDK errors (they name users, chats, posts)
  [/(documents\/)[^\s'"]+/g, '$1[path]'],
  // long opaque ids/secrets
  [/\b[A-Za-z0-9_-]{32,}\b/g, '[id]'],
  // Phase 2E: 20–31 character ids mixing letters and digits — Firebase uids
  // (28) and Firestore auto-ids (20). Plain words are kept (they have no digits).
  [/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,31}\b/g, '[id]']
]

/** Redacts secrets and personal data from free text; caps the length. */
export function scrubText(value, max = MAX_MESSAGE) {
  let s = typeof value === 'string' ? value : value == null ? '' : String(value)
  for (const [re, rep] of PATTERNS) s = s.replace(re, rep)
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

// Static route words kept verbatim; every other non-first segment is an id or
// a username and becomes ":id".
const STATIC_SEGMENTS = new Set(['info', 'settings', 'requests', 'edit', 'create', 'saved', 'sell', 'brand', 'brands', 'apply', 'new', 'start', 'deals', 'students', 'selling', 'collection', 'legal', 'about', 'account', 'activity', 'appearance', 'blocked-users', 'change-password', 'close-friends', 'communities', 'delete-account', 'email', 'help', 'messages', 'notifications', 'privacy', 'security', 'username', 'add', 'dashboard', 'create-campaign', 'action', 'terms', 'guidelines', 'delete'])

/** "/messages/abc123/info" → "/messages/:id/info" (no ids or usernames). */
export function routeTemplate(pathname) {
  const parts = String(pathname || '/').split('?')[0].split('#')[0].split('/').filter(Boolean)
  return '/' + parts.map((seg, i) => (i === 0 || STATIC_SEGMENTS.has(seg) ? seg : ':id')).join('/')
}

/** Keeps only "function (file:line:col)"-style frames, without origins or query strings. */
export function scrubStack(stack) {
  if (typeof stack !== 'string' || !stack) return []
  return stack
    .split('\n')
    .slice(1, MAX_STACK_FRAMES + 1)
    .map((line) => line.trim())
    .filter((line) => /^at\s|@/.test(line))
    .map((line) =>
      scrubText(
        line
          .replace(/https?:\/\/[^/\s)]+/g, '') // drop origins (host names, ports)
          .replace(/\?[^:)\s]*/g, ''), // drop query strings (cache busters, tokens)
        MAX_FRAME
      )
    )
}

/**
 * The only shape that may leave the device. `error` may be anything that was
 * thrown; nothing else from it is read (no customData, details, cause bodies).
 */
export function buildCrashReport(error, { kind = 'error', pathname = '/', platform = 'web', appVersion = '0', nowMs = Date.now() } = {}) {
  const name = scrubText(error && error.name ? error.name : typeof error, 60) || 'Error'
  const code = error && typeof error.code === 'string' ? scrubText(error.code, 60) : null
  return {
    kind: ['error', 'unhandledrejection', 'react'].includes(kind) ? kind : 'error',
    name,
    code,
    message: scrubText(error && error.message != null ? error.message : String(error)),
    stack: scrubStack(error && error.stack),
    route: routeTemplate(pathname),
    platform: platform === 'android' ? 'android' : 'web',
    appVersion: scrubText(appVersion, 40),
    ts: nowMs
  }
}
