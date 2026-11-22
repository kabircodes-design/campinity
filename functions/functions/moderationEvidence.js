/**
 * Moderation evidence — private copies of content removed by admins.
 *
 * When an admin removes a post, comment or story, hides a Marketplace
 * listing, or removes a Lost & Found item, the content's text and files are
 * preserved here FIRST; only then is the original removed. If preserving
 * fails, the removal is aborted (evidence is never lost silently).
 *
 *   Storage   moderationEvidence/{caseId}/{n}-{name}   server-only (storage.rules
 *             deny all clients), copied WITHOUT a download token
 *   Firestore moderationEvidence/{caseId}              server-only (default deny)
 *             { targetType, targetId, ownerUid, reportId, removedByAdminUid,
 *               textSnapshot, snapshot, media: [{ original, path, md5Hash, crc32c,
 *               size, contentType }], createdAt, retainUntil, legalHold, status }
 *
 * Retention: RETENTION_MS (180 days) from capture, then deleted by the hourly
 * retention job unless an admin placed a legal hold. Admins view evidence only
 * through device-bound admin functions, which audit-log every view. Account
 * deletion does not remove evidence (like reports and the audit log); this is
 * disclosed in the Privacy Policy.
 */

const { removeDownloadTokens } = require('./privateMediaTokens.js')

const RETENTION_MS = 180 * 24 * 60 * 60 * 1000
const MAX_TEXT = 5000

function safeName(path) {
  return (String(path).split('/').pop() || 'file').replace(/[^\w.\-]+/g, '_').slice(-120)
}

function makeModerationEvidence({ db, bucket, now = () => Date.now(), log = () => {} }) {
  const col = () => db.collection('moderationEvidence')

  /**
   * Copies files + writes the record. Throws if any existing file can't be
   * copied. Files that no longer exist are recorded as missing, not fatal.
   */
  async function capture({ targetType, targetId, ownerUid = null, reportId = null, adminUid = null, textSnapshot = '', snapshot = {}, files = [] }) {
    if (!targetType || !targetId) throw new Error('targetType and targetId are required')
    const caseId = `${targetType}_${String(targetId).replace(/[^\w-]/g, '_')}_${now()}`
    const media = []
    const unique = Array.from(new Set(files.filter((f) => typeof f === 'string' && f && !f.includes('..'))))
    for (let i = 0; i < unique.length; i++) {
      const original = unique[i]
      const src = bucket.file(original)
      const [exists] = await src.exists()
      if (!exists) {
        media.push({ original, path: null, missing: true })
        continue
      }
      const dest = `moderationEvidence/${caseId}/${i}-${safeName(original)}`
      await src.copy(bucket.file(dest))
      // No bearer link may exist for evidence; tag the object with its case.
      await bucket.file(dest).setMetadata({ metadata: { evidenceCase: caseId } })
      await removeDownloadTokens(bucket.file(dest), (await bucket.file(dest).getMetadata())[0]?.metadata?.firebaseStorageDownloadTokens || null)
      const [meta] = await bucket.file(dest).getMetadata()
      media.push({ original, path: dest, md5Hash: meta.md5Hash || null, crc32c: meta.crc32c || null, size: Number(meta.size) || 0, contentType: meta.contentType || null })
    }
    const createdAtMs = now()
    await col().doc(caseId).set({
      caseId,
      targetType,
      targetId: String(targetId),
      ownerUid,
      reportId,
      removedByAdminUid: adminUid,
      textSnapshot: String(textSnapshot || '').slice(0, MAX_TEXT),
      snapshot,
      media,
      createdAtMs,
      retainUntilMs: createdAtMs + RETENTION_MS,
      legalHold: false,
      status: 'active'
    })
    return { caseId, media }
  }

  /** Copies an evidence file back to a public location (unhide / restore). Returns a token URL. */
  async function restoreFile(evidencePath, destPath) {
    if (!evidencePath || !evidencePath.startsWith('moderationEvidence/')) throw new Error('not an evidence path')
    await bucket.file(evidencePath).copy(bucket.file(destPath))
    const token = require('node:crypto').randomUUID()
    await bucket.file(destPath).setMetadata({ metadata: { firebaseStorageDownloadTokens: token, evidenceCase: null } })
    const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST ? `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}` : 'https://firebasestorage.googleapis.com'
    return `${host}/v0/b/${bucket.name}/o/${encodeURIComponent(destPath)}?alt=media&token=${token}`
  }

  async function get(caseId) {
    const snap = await col().doc(String(caseId)).get()
    return snap.exists ? snap.data() : null
  }

  async function list({ limit = 50, targetType = null } = {}) {
    let q = col().orderBy('createdAtMs', 'desc').limit(Math.min(100, limit))
    if (targetType) q = col().where('targetType', '==', targetType).orderBy('createdAtMs', 'desc').limit(Math.min(100, limit))
    const snap = await q.get()
    return snap.docs.map((d) => {
      const e = d.data()
      return { caseId: e.caseId, targetType: e.targetType, targetId: e.targetId, ownerUid: e.ownerUid, reportId: e.reportId, createdAtMs: e.createdAtMs, retainUntilMs: e.retainUntilMs, legalHold: e.legalHold, mediaCount: (e.media || []).filter((m) => m.path).length }
    })
  }

  async function setHold(caseId, hold) {
    const ref = col().doc(String(caseId))
    const snap = await ref.get()
    if (!snap.exists) return false
    await ref.update({ legalHold: Boolean(hold) })
    return true
  }

  /** Deletes expired, non-held evidence (files + record). Bounded, idempotent. */
  async function cleanupExpired({ maxCases = 200 } = {}) {
    const out = { deleted: 0, held: 0 }
    const snap = await col().where('retainUntilMs', '<', now()).limit(maxCases).get()
    for (const d of snap.docs) {
      const e = d.data()
      if (e.legalHold) {
        out.held++
        continue
      }
      for (const m of e.media || []) {
        if (m.path && m.path.startsWith(`moderationEvidence/${e.caseId}/`)) await bucket.file(m.path).delete({ ignoreNotFound: true })
      }
      await d.ref.delete()
      out.deleted++
    }
    return out
  }

  return { capture, restoreFile, get, list, setHold, cleanupExpired, log }
}

module.exports = { makeModerationEvidence, RETENTION_MS }
