/**
 * reportClientError — receives scrubbed crash reports from the web app and
 * the Android WebView and writes them to Cloud Logging in the shape Google
 * Cloud Error Reporting groups automatically. PREPARED FOR LAUNCH: the app
 * only sends reports when built with VITE_CRASH_REPORTING=on, and this
 * function only exists in production once deployed — both need approval
 * (docs/CRASH_REPORTING_PLAN.md).
 *
 * Privacy (never trust the client):
 *  - Only whitelisted fields are read; every string is re-scrubbed here with
 *    the same rules as src/diagnostics/scrub.js and capped.
 *  - No user id is logged — only whether the caller was signed in.
 *  - No request headers, IP addresses or bodies are logged. The IP is only
 *    used, hashed, as a rate-limit key for signed-out callers.
 *  - Rate limited (LIMITS.clientError) to bound log volume and cost.
 */
const crypto = require('crypto')

const MAX_MESSAGE = 300
const MAX_FRAMES = 15
const MAX_FRAME = 200
const PATTERNS = [
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[token]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token]'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, '[api-key]'],
  [/([?&#](?:token|access_token|id_token|refresh_token|oobCode|apiKey|key|code|password|pwd|t|sig|signature)=)[^&#\s"']+/gi, '$1[redacted]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/\+?\d[\d\s-]{8,}\d/g, '[number]'],
  // Phase 2E: same as src/diagnostics/scrub.js — document paths, then ids.
  [/(documents\/)[^\s'"]+/g, '$1[path]'],
  [/\b[A-Za-z0-9_-]{32,}\b/g, '[id]'],
  [/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,31}\b/g, '[id]']
]
function scrub(value, max) {
  let s = typeof value === 'string' ? value : ''
  for (const [re, rep] of PATTERNS) s = s.replace(re, rep)
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
// Route templates only ("/messages/:id/info"). Same allow-list as the client
// (src/diagnostics/scrub.js): after the first segment, only known static route
// words survive — anything else (ids, usernames) becomes ":id".
const STATIC_SEGMENTS = new Set(['info', 'settings', 'requests', 'edit', 'create', 'saved', 'sell', 'brand', 'brands', 'apply', 'new', 'start', 'deals', 'students', 'selling', 'collection', 'legal', 'about', 'account', 'activity', 'appearance', 'blocked-users', 'change-password', 'close-friends', 'communities', 'delete-account', 'email', 'help', 'messages', 'notifications', 'privacy', 'security', 'username', 'add', 'dashboard', 'create-campaign', 'action', 'terms', 'guidelines', 'delete'])
function cleanRoute(route) {
  const parts = (typeof route === 'string' ? route : '/').split('?')[0].split('#')[0].split('/').filter(Boolean).slice(0, 6)
  return '/' + parts.map((p, i) => (i === 0 ? (/^[a-z][a-z-]{0,30}$/.test(p) ? p : ':id') : STATIC_SEGMENTS.has(p) ? p : ':id')).join('/')
}

function sanitizeReport(data) {
  const d = data && typeof data === 'object' ? data : {}
  const stack = Array.isArray(d.stack) ? d.stack.slice(0, MAX_FRAMES).map((f) => scrub(f, MAX_FRAME)).filter(Boolean) : []
  return {
    kind: ['error', 'unhandledrejection', 'react'].includes(d.kind) ? d.kind : 'error',
    name: scrub(d.name, 60) || 'Error',
    code: typeof d.code === 'string' ? scrub(d.code, 60) : null,
    message: scrub(d.message, MAX_MESSAGE),
    stack,
    route: cleanRoute(d.route),
    platform: d.platform === 'android' ? 'android' : 'web',
    appVersion: scrub(d.appVersion, 40).replace(/[^\w.+-]/g, '') || '0'
  }
}

function makeClientErrorReporter({ HttpsError, limiter = null, limits = null, logger = console, salt = 'campinity-client-errors' }) {
  async function handle(request) {
    const raw = request && request.data
    if (!raw || typeof raw !== 'object' || JSON.stringify(raw).length > 8000) throw new HttpsError('invalid-argument', 'Bad report.')
    const uid = request.auth && request.auth.uid
    if (limiter && limits) {
      const ip = (request.rawRequest && (request.rawRequest.ip || '')) || ''
      const who = uid ? `u_${crypto.createHash('sha256').update(`${salt}:${uid}`).digest('hex').slice(0, 24)}` : `ip_${crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 24)}`
      await limiter.consume(`clientError_${who}`, limits.clientError)
    }
    const r = sanitizeReport(raw)
    // Error Reporting picks up entries with this @type and a stack-like message.
    const message = [`${r.name}: ${r.message}`, ...r.stack.map((f) => `    ${f.startsWith('at ') ? f : `at ${f}`}`)].join('\n')
    logger.error(message, {
      '@type': 'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent',
      serviceContext: { service: r.platform === 'android' ? 'campinity-android-webview' : 'campinity-web', version: r.appVersion },
      context: { httpRequest: { url: r.route } },
      clientError: { kind: r.kind, code: r.code, route: r.route, signedIn: Boolean(uid) }
    })
    return { ok: true }
  }
  return { handle, sanitizeReport }
}

module.exports = { makeClientErrorReporter, sanitizeReport, cleanRoute }
