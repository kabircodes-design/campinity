/**
 * Private media access (callable `getPrivateMediaUrls` + HTTPS `mediaProxy`).
 *
 * Private files — chat media (chatMedia/{chatId}/{uid}/…) and story media
 * (stories/{owner}/{storyId}/… and legacy stories/{owner}/{file}) — are no
 * longer reached through permanent download links. A signed-in client asks
 * this function for access; the server checks, for every path:
 *   - the caller is signed in and not suspended;
 *   - chat media: the caller is a CURRENT participant of that chat;
 *   - story media: the caller owns the story, or the story is still live,
 *     belongs to the owner named in the path, the caller is in its audience
 *     (public / follower / close friend), and NEITHER side has blocked the
 *     other.
 * Allowed paths get a URL that expires after URL_TTL_MS (10 minutes):
 *   - a V4 signed Cloud Storage URL when the Functions service account can
 *     sign (needs "Service Account Token Creator" — see docs), otherwise
 *   - a URL to this project's `mediaProxy` function carrying an HMAC token
 *     (no IAM role needed). The proxy re-validates the token and streams the
 *     file (with HTTP Range support for audio/video).
 * Denied paths are simply left out — the response never says why.
 * Revocation: links die by expiry; rotating serverSecrets/mediaProxy kills
 * every outstanding proxy link at once.
 */
const crypto = require('node:crypto')

const URL_TTL_MS = 10 * 60 * 1000
const MAX_PATHS = 50
const RATE_WINDOW_MS = 60 * 1000
const RATE_MAX_PATHS = 600
const PROXY_PREFIXES = ['chatMedia/', 'stories/', 'moderationEvidence/', 'communityMedia/']

const CHAT_RE = /^chatMedia\/([^/]+)\/([^/]+)\/([^/]+)$/
// Phase 4A (D3): photos of a PRIVATE community's members-only posts.
const COMMUNITY_RE = /^communityMedia\/([^/]+)\/([^/]+)\/([^/]+)$/
const STORY_RE = /^stories\/([^/]+)\/([^/]+)\/([^/]+)$/
const LEGACY_STORY_RE = /^stories\/([^/]+)\/([^/]+)$/

function isCleanPath(p) {
  return typeof p === 'string' && p.length > 0 && p.length <= 1024 && !p.includes('..') && !p.includes('//') && !p.startsWith('/') && !p.endsWith('/')
}

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const fromB64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')

function makePrivateMedia({ db, bucket, HttpsError, now = () => Date.now(), mode = process.env.MEDIA_URL_MODE || 'auto', log = () => {} }) {
  let signingWorks = mode === 'signed' ? true : mode === 'proxy' ? false : null // null = unknown, try once
  let proxyKey = null

  // ---------------------------------------------------------------- proxy tokens
  async function getProxyKey() {
    if (proxyKey) return proxyKey
    const ref = db.collection('serverSecrets').doc('mediaProxy')
    const key = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (snap.exists && typeof snap.data().key === 'string') return snap.data().key
      const fresh = crypto.randomBytes(32).toString('base64')
      tx.set(ref, { key: fresh, createdAt: new Date(now()) })
      return fresh
    })
    proxyKey = Buffer.from(key, 'base64')
    return proxyKey
  }
  const sign = (key, payload) => b64url(crypto.createHmac('sha256', key).update(payload).digest())

  async function issueProxyToken(path, uid, expMs, { download = false } = {}) {
    const payload = b64url(JSON.stringify({ p: path, u: uid, e: expMs, d: download ? 1 : 0, v: 1 }))
    return `${payload}.${sign(await getProxyKey(), payload)}`
  }

  /** Verifies a proxy token; returns { path, uid, expMs, download } or null. */
  async function verifyProxyToken(token) {
    if (typeof token !== 'string' || token.length > 4096 || !token.includes('.')) return null
    const [payload, mac] = token.split('.')
    const expected = sign(await getProxyKey(), payload)
    const a = Buffer.from(mac || '')
    const b = Buffer.from(expected)
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
    let data
    try {
      data = JSON.parse(fromB64url(payload).toString('utf8'))
    } catch {
      return null
    }
    if (!data || typeof data.p !== 'string' || typeof data.e !== 'number' || data.e < now()) return null
    if (!isCleanPath(data.p) || !PROXY_PREFIXES.some((pre) => data.p.startsWith(pre))) return null
    return { path: data.p, uid: data.u, expMs: data.e, download: data.d === 1 }
  }

  // ---------------------------------------------------------------- authorization
  function makeContext(uid) {
    const cache = new Map()
    const get = (path) => {
      if (!cache.has(path)) cache.set(path, db.doc(path).get())
      return cache.get(path)
    }
    return { uid, get }
  }

  async function isBlockedEitherWay(ctx, a, b) {
    const [x, y] = await Promise.all([ctx.get(`users/${a}/blockedUsers/${b}`), ctx.get(`users/${b}/blockedUsers/${a}`)])
    return x.exists || y.exists
  }

  async function storyAllows(ctx, owner, storyId, storySnap) {
    const snap = storySnap || (await ctx.get(`stories/${storyId}`))
    if (!snap.exists) return false
    const story = snap.data()
    if (story.userId !== owner) return false // path must belong to the story's owner
    if (ctx.uid === owner) return true
    const exp = story.expiresAt && story.expiresAt.toMillis ? story.expiresAt.toMillis() : 0
    if (!exp || exp <= now()) return false // expired stories: owner only
    if (await isBlockedEitherWay(ctx, ctx.uid, owner)) return false
    const visibility = story.visibility || 'public'
    if (visibility === 'public') return true
    if (visibility === 'followers') {
      // Phase 1 security fix (P0-4): the follow record's own fields must name
      // this viewer and this owner — a record that merely exists under the
      // expected id (e.g. one written before firestore.rules checked it) is
      // not enough.
      const follow = await ctx.get(`follows/${ctx.uid}_${owner}`)
      return follow.exists && follow.data().followerId === ctx.uid && follow.data().followingId === owner
    }
    if (visibility === 'closeFriends') return (await ctx.get(`users/${owner}/closeFriends/${ctx.uid}`)).exists
    return false
  }

  /** Is `uid` allowed to read `path`? (ctx caches reads across a batch) */
  async function authorize(ctx, path) {
    if (!isCleanPath(path)) return false
    let m = path.match(CHAT_RE)
    if (m) {
      const [, chatId] = m
      const chat = await ctx.get(`chats/${chatId}`)
      return chat.exists && Array.isArray(chat.data().participants) && chat.data().participants.includes(ctx.uid)
    }
    m = path.match(COMMUNITY_RE)
    if (m) {
      // Phase 4A (D3): approved members and staff of that community only
      // (same test as firestore.rules canReadCommunityContent).
      const [, communityId] = m
      if ((await ctx.get(`communityMembers/${communityId}_${ctx.uid}`)).exists) return true
      const c = await ctx.get(`communities/${communityId}`)
      if (!c.exists) return false
      const d = c.data()
      return d.ownerId === ctx.uid || (d.admins || []).includes(ctx.uid) || (d.moderators || []).includes(ctx.uid)
    }
    m = path.match(STORY_RE)
    if (m) {
      const [, owner, storyId] = m
      if (ctx.uid === owner) return true
      return storyAllows(ctx, owner, storyId)
    }
    m = path.match(LEGACY_STORY_RE)
    if (m) {
      const [, owner] = m
      if (ctx.uid === owner) return true
      const q = await db.collection('stories').where('storagePath', '==', path).limit(1).get()
      if (q.empty) return false
      return storyAllows(ctx, owner, q.docs[0].id, q.docs[0])
    }
    return false
  }

  // ---------------------------------------------------------------- URL minting
  async function signedUrl(path, expMs) {
    if (signingWorks === false) return null
    try {
      const [url] = await bucket.file(path).getSignedUrl({ version: 'v4', action: 'read', expires: expMs })
      signingWorks = true
      return url
    } catch (err) {
      if (signingWorks === null) log('signed URLs unavailable; using mediaProxy', { message: err && err.message })
      signingWorks = false
      return null
    }
  }

  async function mintUrl(path, uid, { proxyBase, download = false, ttlMs = URL_TTL_MS } = {}) {
    const expMs = now() + ttlMs
    const direct = download ? null : await signedUrl(path, expMs)
    if (direct) return { url: direct, expiresAtMs: expMs }
    const token = await issueProxyToken(path, uid, expMs, { download })
    return { url: `${proxyBase}?t=${encodeURIComponent(token)}`, expiresAtMs: expMs }
  }

  async function checkRate(uid, count) {
    const ref = db.collection('rateLimits').doc(`privateMedia_${uid}`)
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const d = snap.exists ? snap.data() : {}
      const t = now()
      const fresh = !d.windowStartMs || t - d.windowStartMs >= RATE_WINDOW_MS
      const used = fresh ? 0 : d.count || 0
      if (used + count > RATE_MAX_PATHS) throw new HttpsError('resource-exhausted', 'Too many media requests. Please wait a moment.')
      tx.set(ref, { windowStartMs: fresh ? t : d.windowStartMs, count: used + count })
    })
  }

  /** Callable handler. */
  async function handle(request, { proxyBase }) {
    const uid = request.auth && request.auth.uid
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to view media.')
    const raw = request.data && request.data.paths
    if (!Array.isArray(raw) || raw.length === 0) return { urls: {} }
    if (raw.length > MAX_PATHS) throw new HttpsError('invalid-argument', `At most ${MAX_PATHS} files per request.`)
    const paths = Array.from(new Set(raw.filter((p) => typeof p === 'string')))
    const download = request.data && request.data.download === true

    const me = await db.collection('users').doc(uid).get()
    const suspended = me.exists && me.data().moderationStatus === 'suspended'
    await checkRate(uid, paths.length)

    const ctx = makeContext(uid)
    const urls = {}
    await Promise.all(
      paths.map(async (path) => {
        try {
          const ownFile = path.startsWith(`chatMedia/`) || path.startsWith(`communityMedia/`) ? path.split('/')[2] === uid : path.startsWith(`stories/${uid}/`)
          if (suspended && !ownFile) return
          if (!(await authorize(ctx, path))) return
          urls[path] = await mintUrl(path, uid, { proxyBase, download })
        } catch (err) {
          log('media access check failed', { path, message: err && err.message })
        }
      })
    )
    return { urls }
  }

  /** HTTPS proxy handler: GET/HEAD ?t=<token>, with Range support. */
  async function serveProxy(req, res) {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Access-Control-Allow-Origin', '*')
    res.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges')
    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods', 'GET, HEAD')
      res.set('Access-Control-Allow-Headers', 'Range')
      return res.status(204).end()
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).end()
    const claim = await verifyProxyToken(req.query && req.query.t)
    if (!claim) return res.status(403).send('Link expired or invalid.')
    const file = bucket.file(claim.path)
    let meta
    try {
      ;[meta] = await file.getMetadata()
    } catch {
      return res.status(404).send('Not found.')
    }
    const size = Number(meta.size) || 0
    res.set('Content-Type', meta.contentType || 'application/octet-stream')
    res.set('Accept-Ranges', 'bytes')
    res.set('Cache-Control', `private, max-age=${Math.max(0, Math.floor((claim.expMs - now()) / 1000))}`)
    const name = (claim.path.split('/').pop() || 'file').replace(/^\d+-/, '').replace(/[^\w.\- ]+/g, '_')
    res.set('Content-Disposition', `${claim.download ? 'attachment' : 'inline'}; filename="${name}"`)
    let start = 0
    let end = size - 1
    const range = typeof req.headers.range === 'string' ? req.headers.range.match(/^bytes=(\d*)-(\d*)$/) : null
    if (range && size > 0) {
      if (range[1] === '' && range[2] !== '') {
        start = Math.max(0, size - Number(range[2]))
      } else {
        start = Number(range[1] || 0)
        if (range[2] !== '') end = Math.min(size - 1, Number(range[2]))
      }
      if (start > end || start >= size) {
        res.set('Content-Range', `bytes */${size}`)
        return res.status(416).end()
      }
      res.status(206)
      res.set('Content-Range', `bytes ${start}-${end}/${size}`)
    } else {
      res.status(200)
    }
    res.set('Content-Length', String(size === 0 ? 0 : end - start + 1))
    if (req.method === 'HEAD' || size === 0) return res.end()
    return new Promise((resolve) => {
      file
        .createReadStream({ start, end })
        .on('error', () => {
          if (!res.headersSent) res.status(500)
          res.end()
          resolve()
        })
        .pipe(res)
        .on('finish', resolve)
    })
  }

  return { handle, serveProxy, authorize: (uid, path) => authorize(makeContext(uid), path), mintUrl, issueProxyToken, verifyProxyToken, _internal: { isCleanPath } }
}

/** Public proxy URL for this deployment (emulator-aware). */
function proxyBaseFor(request, projectId) {
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    const host = (request && request.rawRequest && request.rawRequest.headers && request.rawRequest.headers.host) || '127.0.0.1:5001'
    return `http://${host}/${projectId}/us-central1/mediaProxy`
  }
  return `https://us-central1-${projectId}.cloudfunctions.net/mediaProxy`
}

module.exports = { makePrivateMedia, proxyBaseFor, URL_TTL_MS, MAX_PATHS, PROXY_PREFIXES }
