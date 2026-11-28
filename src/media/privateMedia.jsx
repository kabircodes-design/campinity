import { useEffect, useState } from 'react'

/**
 * Private media (chat photos/files/voice notes, group photos, story media)
 * is never shown through a permanent download link. Records store either
 * the Storage PATH (new uploads) or, for older records, a legacy download
 * URL; this module turns either into a short-lived URL from the server
 * (getPrivateMediaUrls), which checks participants / story audience /
 * blocks / suspension.
 *
 * - Requests are batched (one call per screen, up to 50 paths) and cached
 *   until shortly before they expire.
 * - Anything that is not private media (public avatars, product photos,
 *   blob:/data: previews) passes through only if it is a safe URL
 *   (safePublicUrl: https:, blob:, or a data: IMAGE) — never javascript:,
 *   data:text/html or other schemes (Phase 4A, WS1).
 * - Chat attachments use `privateOnly`: anything that isn't this app's
 *   private storage (path or legacy Firebase Storage URL) resolves to
 *   nothing, so a link or tracking image stored before the Firestore rule
 *   tightening is never rendered or opened.
 */

/**
 * Phase 4A (WS1, audit P1-7): the only kinds of non-private URL the app will
 * render or link. Everything else (javascript:, vbscript:, data:text/html,
 * file:, relative junk…) becomes null.
 */
export function safePublicUrl(source) {
  if (typeof source !== 'string') return null
  const s = source.trim()
  if (!s) return null
  if (/^https:\/\//i.test(s) || /^blob:/i.test(s)) return s
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,]/i.test(s)) return s
  return null
}

// Phase 4A (D3): + communityMedia/ (private-community post photos).
const PRIVATE_PREFIXES = ['chatMedia/', 'stories/', 'communityMedia/']
const REFRESH_MARGIN_MS = 60 * 1000
const BATCH_DELAY_MS = 15
const MAX_BATCH = 50

/** Storage path for a private-media reference (path or legacy download URL), else null. */
export function privatePathOf(source) {
  if (typeof source !== 'string' || !source) return null
  if (PRIVATE_PREFIXES.some((p) => source.startsWith(p))) return source
  const m = source.match(/\/v0\/b\/[^/]+\/o\/([^?#]+)/)
  if (!m) return null
  try {
    const path = decodeURIComponent(m[1])
    return PRIVATE_PREFIXES.some((p) => path.startsWith(p)) ? path : null
  } catch {
    return null
  }
}

const cache = new Map() // path -> { url, expiresAtMs }
const waiting = new Map() // path -> [{ resolve, reject }]
let timer = null
let callableImpl = null

/**
 * Drops every short-lived URL minted for the signed-in account (Phase 3:
 * called on sign-out by accountService.endSession, so the next account on
 * this page never reuses one). Requests still in flight resolve normally.
 */
export function clearPrivateMediaCache() {
  cache.clear()
}

/** Test hook: replace the server call. */
export function __setPrivateMediaCallable(fn) {
  callableImpl = fn
  cache.clear()
}

async function callServer(paths, opts = {}) {
  if (callableImpl) return callableImpl(paths, opts)
  const { getFunctions, httpsCallable } = await import('firebase/functions')
  const res = await httpsCallable(getFunctions(), 'getPrivateMediaUrls')({ paths, ...(opts.download ? { download: true } : {}) })
  return res.data?.urls || {}
}

async function flush() {
  timer = null
  const paths = Array.from(waiting.keys()).slice(0, MAX_BATCH)
  const handlers = paths.map((p) => [p, waiting.get(p)])
  paths.forEach((p) => waiting.delete(p))
  if (waiting.size) timer = setTimeout(flush, 0)
  try {
    const urls = await callServer(paths)
    for (const [p, list] of handlers) {
      const hit = urls[p]
      if (hit?.url) cache.set(p, hit)
      list.forEach(({ resolve }) => resolve(hit?.url || null))
    }
  } catch (err) {
    for (const [, list] of handlers) list.forEach(({ reject }) => reject(err))
  }
}

/** Resolves one reference to a displayable URL (or null if not allowed). */
export function resolvePrivateMedia(source, { privateOnly = false } = {}) {
  const path = privatePathOf(source)
  if (!path) return Promise.resolve(privateOnly ? null : safePublicUrl(source))
  const hit = cache.get(path)
  if (hit && hit.expiresAtMs - Date.now() > REFRESH_MARGIN_MS) return Promise.resolve(hit.url)
  return new Promise((resolve, reject) => {
    if (!waiting.has(path)) waiting.set(path, [])
    waiting.get(path).push({ resolve, reject })
    if (!timer) timer = setTimeout(flush, BATCH_DELAY_MS)
  })
}

/** Fresh, attachment-style URL for "open/download file" taps (never cached). */
export async function freshDownloadUrl(source, { privateOnly = false } = {}) {
  const path = privatePathOf(source)
  if (!path) return privateOnly ? null : safePublicUrl(source)
  const urls = await callServer([path], { download: true })
  return urls[path]?.url || null
}

/**
 * React hook: { url, loading, failed } for a path / legacy URL / public URL.
 * Re-resolves automatically when the short-lived URL is about to expire.
 */
export function usePrivateMediaUrl(source, { privateOnly = false } = {}) {
  const isPrivate = Boolean(privatePathOf(source))
  // Not private media: only a safe URL (or, for chat attachments, nothing).
  const passthrough = () => {
    const url = privateOnly ? null : safePublicUrl(source)
    return { url, loading: false, failed: Boolean(source) && !url }
  }
  const [state, setState] = useState(() => {
    if (!isPrivate) return passthrough()
    const hit = cache.get(privatePathOf(source))
    return hit && hit.expiresAtMs - Date.now() > REFRESH_MARGIN_MS ? { url: hit.url, loading: false, failed: false } : { url: null, loading: true, failed: false }
  })
  useEffect(() => {
    if (!isPrivate) {
      setState(passthrough())
      return undefined
    }
    let cancelled = false
    let refreshTimer = null
    const load = () => {
      resolvePrivateMedia(source).then(
        (url) => {
          if (cancelled) return
          setState({ url, loading: false, failed: !url })
          const hit = cache.get(privatePathOf(source))
          if (hit) refreshTimer = setTimeout(load, Math.max(5000, hit.expiresAtMs - Date.now() - REFRESH_MARGIN_MS))
        },
        () => !cancelled && setState({ url: null, loading: false, failed: true })
      )
    }
    load()
    return () => {
      cancelled = true
      if (refreshTimer) clearTimeout(refreshTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, isPrivate, privateOnly])
  return state
}

/**
 * Drop-in <img>/<video>/<audio> for private media references. Renders
 * nothing (or `fallback`) until a short-lived URL is available, and the
 * fallback if access is denied or the file is gone.
 */
export function PrivateMedia({ source, kind = 'image', fallback = null, privateOnly = false, ...props }) {
  const { url, failed } = usePrivateMediaUrl(source, { privateOnly })
  if (failed || !url) return failed ? fallback : props.placeholder || null
  const { placeholder: _ignored, ...rest } = props
  if (kind === 'video') return <video src={url} {...rest} />
  if (kind === 'audio') return <audio src={url} {...rest} />
  return <img src={url} {...rest} />
}
