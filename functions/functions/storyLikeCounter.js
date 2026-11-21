/**
 * Server-maintained story like count (trigger `onStoryLikeWritten`).
 *
 * storyLikes are private (only the liker and the story owner can read
 * them), so non-owners can no longer count them client-side. Instead, every
 * like/unlike triggers a RECOUNT of stories/{storyId}.likesCount inside a
 * transaction (aggregate count query + update). Recounting rather than
 * incrementing makes it idempotent and self-healing: Cloud Functions
 * triggers are at-least-once, and a retried or duplicated event just writes
 * the same correct value again. Concurrent recounts are serialised by the
 * transaction on the story document. A deleted story is left alone.
 */

function makeStoryLikeCounter({ db }) {
  async function recount(storyId) {
    if (!storyId || typeof storyId !== 'string') return null
    const storyRef = db.collection('stories').doc(storyId)
    return db.runTransaction(async (tx) => {
      const story = await tx.get(storyRef)
      if (!story.exists) return null
      const agg = await tx.get(db.collection('storyLikes').where('storyId', '==', storyId).count())
      const count = agg.data().count
      if (story.data().likesCount !== count) tx.update(storyRef, { likesCount: count })
      return count
    })
  }

  /** Firestore onDocumentWritten handler body: event.data.before / after snapshots. */
  async function onLikeWritten(event, { maxAgeMs = 24 * 60 * 60 * 1000, now = Date.now() } = {}) {
    // Retries are enabled; give up on events older than a day (a later like
    // event or the next recount fixes the count anyway).
    if (event.time && now - Date.parse(event.time) > maxAgeMs) return null
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null
    const storyId = (after && after.storyId) || (before && before.storyId)
    return recount(storyId)
  }

  return { recount, onLikeWritten }
}

module.exports = { makeStoryLikeCounter }
