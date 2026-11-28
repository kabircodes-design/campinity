/**
 * User-facing error text. Our own thrown Errors (no `code`) are written for
 * people; Firebase errors carry a `code` and an internal message (device
 * testing showed "PERMISSION_DENIED: evaluation error at L907…" verbatim in
 * the community and group pages), so those get the plain fallback instead.
 */
export function friendlyError(err, fallback) {
  return !err?.code && err?.message ? err.message : fallback
}
