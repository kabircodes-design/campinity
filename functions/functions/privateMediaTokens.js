/**
 * Removes the permanent Firebase download token from private files.
 * Firebase Storage attaches `firebaseStorageDownloadTokens` metadata to files
 * uploaded through the client SDK; anyone holding the resulting URL can read
 * the file forever. For private prefixes the token is removed, so the only
 * way to read the file is a short-lived URL from getPrivateMediaUrls.
 *
 * removeDownloadTokens(file): sets the token to null (Cloud Storage deletes
 * the key) and verifies; where a backend keeps the key anyway (the Storage
 * emulator does), the token is replaced with a random value that is never
 * returned or stored, which revokes every previously issued link just the
 * same. Idempotent.
 */
const crypto = require('node:crypto')

// Phase 4A (D3): + communityMedia/ (private-community post photos).
const PRIVATE_PREFIXES = ['chatMedia/', 'stories/', 'moderationEvidence/', 'communityMedia/']

async function removeDownloadTokens(file, previousToken = null) {
  await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } })
  const [meta] = await file.getMetadata()
  const still = meta && meta.metadata && meta.metadata.firebaseStorageDownloadTokens
  if (!still || String(still).includes('revoked-')) return 'removed'
  if (previousToken && still !== previousToken) return 'removed'
  await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: `revoked-${crypto.randomBytes(24).toString('hex')}` } })
  return 'rotated'
}

async function stripDownloadToken({ bucket, object }) {
  const name = object && object.name
  if (!name || !PRIVATE_PREFIXES.some((p) => name.startsWith(p))) return { stripped: false, reason: 'not-private' }
  const custom = (object.metadata && object.metadata) || {}
  const token = custom.firebaseStorageDownloadTokens
  if (!token || String(token).includes('revoked-')) return { stripped: false, reason: 'no-token' }
  await removeDownloadTokens(bucket.file(name), token)
  return { stripped: true }
}

module.exports = { stripDownloadToken, removeDownloadTokens, PRIVATE_PREFIXES }
