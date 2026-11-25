/**
 * Expired-story cleanup (scheduled function `cleanupExpiredStories`).
 *
 * Stories are shown for 24 h (STORY_LIFETIME_MS in storyService.js) but were
 * never deleted afterwards: the document, its media file, its views/likes
 * and comments stayed forever. This removes them after a retention grace
 * period.
 *
 * RETENTION
 *   - Kept for GRACE_MS (7 days) after expiry, so replies, notifications and
 *     reports made around expiry still resolve.
 *   - A story with a PENDING report is kept until the report is resolved, so
 *     moderators can still see the reported content.
 *   - Then deleted: the story doc + its comments subcollection, its
 *     storyViews and storyLikes, and its media file — only if the stored
 *     storagePath is inside stories/{owner}/ (a story can never cause another
 *     file to be deleted).
 *
 * Idempotent and bounded: each run handles at most maxStories, oldest first;
 * re-running simply finds less to do. Safe to run concurrently (deletes of
 * already-deleted docs/files are no-ops).
 */

const GRACE_MS = 7 * 24 * 60 * 60 * 1000
const PAGE = 300

function makeStoryCleanup({ db, bucket, now = () => Date.now(), log = () => {} }) {
  async function deleteQuery(query) {
    let n = 0
    for (;;) {
      const snap = await query.limit(PAGE).get()
      if (snap.empty) return n
      const batch = db.batch()
      snap.docs.forEach((d) => batch.delete(d.ref))
      await batch.commit()
      n += snap.size
      if (snap.size < PAGE) return n
    }
  }

  async function hasPendingReport(storyId) {
    const reports = await db.collection('reports').where('targetId', '==', storyId).get()
    return reports.docs.some((r) => r.data().targetType === 'story' && (r.data().status || 'pending') === 'pending')
  }

  async function deleteMedia(story) {
    const path = typeof story.storagePath === 'string' ? story.storagePath : ''
    if (!bucket || !story.userId || !path.startsWith(`stories/${story.userId}/`) || path.includes('..')) return false
    await bucket.file(path).delete({ ignoreNotFound: true })
    return true
  }

  /** One cleanup pass. Returns counts; never throws for a single bad story. */
  async function run({ maxStories = 500 } = {}) {
    const cutoff = new Date(now() - GRACE_MS)
    const out = { examined: 0, deleted: 0, keptForReport: 0, files: 0, views: 0, likes: 0, failed: 0 }
    let cursor = null
    while (out.examined < maxStories) {
      let q = db.collection('stories').where('expiresAt', '<', cutoff).orderBy('expiresAt').limit(Math.min(100, maxStories - out.examined))
      if (cursor) q = q.startAfter(cursor)
      const snap = await q.get()
      if (snap.empty) break
      for (const doc of snap.docs) {
        out.examined++
        const story = doc.data()
        try {
          if (await hasPendingReport(doc.id)) {
            out.keptForReport++
            continue
          }
          out.views += await deleteQuery(db.collection('storyViews').where('storyId', '==', doc.id))
          out.likes += await deleteQuery(db.collection('storyLikes').where('storyId', '==', doc.id))
          out.reactions = (out.reactions || 0) + await deleteQuery(db.collection('storyReactions').where('storyId', '==', doc.id))
          if (await deleteMedia(story)) out.files++
          await db.recursiveDelete(doc.ref) // story + comments subcollection
          out.deleted++
        } catch (err) {
          out.failed++
          log('story cleanup failed for one story', { storyId: doc.id, message: err && err.message })
        }
      }
      cursor = snap.docs[snap.docs.length - 1]
      if (snap.size < 100) break
    }
    return out
  }

  return { run }
}

module.exports = { makeStoryCleanup, GRACE_MS }
