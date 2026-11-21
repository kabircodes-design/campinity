/**
 * Approved retention cleanups (run by the hourly `scheduledRetentionCleanup`):
 *   - Radar: delete radarLocations not refreshed for RADAR_MAX_AGE_MS (1 h).
 *     radarNearby already ignores locations older than 10 minutes; this
 *     removes the last exact position instead of keeping it forever.
 *   - Moderation quarantine: delete files under quarantine/profilePhotos/
 *     older than QUARANTINE_MAX_AGE_MS (7 days) — photos left there by a
 *     REVIEW decision or a failed/unavailable check.
 * Bounded per run, idempotent, never touches anything outside its scope.
 * (Verification documents and other retention periods are NOT here: they
 * wait for the owner's decision.)
 */

const RADAR_MAX_AGE_MS = 60 * 60 * 1000
const QUARANTINE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const QUARANTINE_PREFIX = 'quarantine/profilePhotos/'

function makeRadarCleanup({ db, now = () => Date.now() }) {
  async function run({ maxAgeMs = RADAR_MAX_AGE_MS, maxDocs = 2000 } = {}) {
    const cutoff = new Date(now() - maxAgeMs)
    const out = { deleted: 0, refreshedMeanwhile: 0 }
    let examined = 0
    while (examined < maxDocs) {
      const snap = await db.collection('radarLocations').where('updatedAt', '<', cutoff).limit(Math.min(300, maxDocs - examined)).get()
      if (snap.empty) break
      examined += snap.size
      for (const d of snap.docs) {
        try {
          // Precondition: only if unchanged since we read it — a location
          // refreshed by radarNearby in the meantime is kept.
          await d.ref.delete({ lastUpdateTime: d.updateTime })
          out.deleted++
        } catch (err) {
          if (err && (err.code === 9 || /FAILED_PRECONDITION|failed-precondition/i.test(String(err.code || err.message)))) out.refreshedMeanwhile++
          else if (!(err && (err.code === 5 || /NOT_FOUND/i.test(String(err.message))))) throw err
        }
      }
      if (snap.size < 300) break
    }
    return out
  }
  return { run }
}

function makeQuarantineCleanup({ bucket, now = () => Date.now() }) {
  async function run({ maxAgeMs = QUARANTINE_MAX_AGE_MS, maxFiles = 2000 } = {}) {
    const cutoff = now() - maxAgeMs
    const out = { deleted: 0, kept: 0 }
    let query = { prefix: QUARANTINE_PREFIX, autoPaginate: false, maxResults: 500 }
    let examined = 0
    while (query && examined < maxFiles) {
      const [files, next] = await bucket.getFiles(query)
      for (const f of files) {
        examined++
        if (!f.name.startsWith(QUARANTINE_PREFIX) || f.name.includes('..')) continue
        const created = Date.parse((f.metadata && (f.metadata.timeCreated || f.metadata.updated)) || '')
        if (!Number.isFinite(created) || created > cutoff) {
          out.kept++
          continue
        }
        await f.delete({ ignoreNotFound: true })
        out.deleted++
      }
      query = next || null
    }
    return out
  }
  return { run }
}

module.exports = { makeRadarCleanup, makeQuarantineCleanup, RADAR_MAX_AGE_MS, QUARANTINE_MAX_AGE_MS, QUARANTINE_PREFIX }
