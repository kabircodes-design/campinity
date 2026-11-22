/**
 * Removes the permanent Firebase download token from private uploads.
 * Firebase Storage attaches `firebaseStorageDownloadTokens` metadata to files
 * uploaded through the client SDK; anyone holding the resulting URL can read
 * the file forever. For private prefixes the token is deleted on upload, so
 * the only way to read the file is a short-lived URL from getPrivateMediaUrls.
 * Idempotent (no token -> no-op).
 */
const PRIVATE_PREFIXES = ['chatMedia/', 'stories/', 'moderationEvidence/']

async function stripDownloadToken({ bucket, object }) {
  const name = object && object.name
  if (!name || !PRIVATE_PREFIXES.some((p) => name.startsWith(p))) return { stripped: false, reason: 'not-private' }
  const custom = (object.metadata && object.metadata) || {}
  if (!custom.firebaseStorageDownloadTokens) return { stripped: false, reason: 'no-token' }
  await bucket.file(name).setMetadata({ metadata: { firebaseStorageDownloadTokens: null } })
  return { stripped: true }
}

module.exports = { stripDownloadToken, PRIVATE_PREFIXES }
