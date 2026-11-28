/**
 * Phase 4A (WS10, audit P1-9, decision D8): server-side throttling for
 * callables. A fixed window per key in rateLimits/{key} (server-only in
 * firestore.rules), updated in a transaction so concurrent calls can't slip
 * past the limit. Same model as getPrivateMediaUrls' own limiter.
 *
 *   const limiter = makeRateLimiter({ db, HttpsError })
 *   await limiter.consume(`groupCreate_${uid}`, LIMITS.groupCreate)
 *
 * Throws HttpsError('resource-exhausted') with a friendly message when the
 * key has used its budget in the current window; nothing is consumed then.
 */
const LIMITS = Object.freeze({
  // Creating group chats: a person rarely creates more than a few an hour.
  groupCreate: { max: 10, windowMs: 60 * 60 * 1000, message: "You're creating groups too quickly. Please try again later." },
  // Adding people to groups (counted per person added).
  groupAddMembers: { max: 60, windowMs: 60 * 60 * 1000, message: "You're adding people too quickly. Please try again later." },
  // Profile-photo moderation calls (each one is a paid provider request).
  photoModeration: { max: 10, windowMs: 60 * 60 * 1000, message: "You've changed your photo too many times. Please try again later." },
  // Client crash reports (clientErrors.js): bounds log volume and cost.
  clientError: { max: 30, windowMs: 60 * 60 * 1000, message: 'Too many reports.' }
})

function makeRateLimiter({ db, HttpsError, now = () => Date.now() }) {
  async function consume(key, { max, windowMs, message }, cost = 1) {
    if (!key || typeof key !== 'string' || key.includes('/')) throw new HttpsError('invalid-argument', 'Bad rate-limit key.')
    const ref = db.collection('rateLimits').doc(key)
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      const d = snap.exists ? snap.data() : {}
      const t = now()
      const fresh = !d.windowStartMs || t - d.windowStartMs >= windowMs
      const used = fresh ? 0 : d.count || 0
      if (used + cost > max) throw new HttpsError('resource-exhausted', message || 'Too many requests. Please try again later.')
      tx.set(ref, { windowStartMs: fresh ? t : d.windowStartMs, count: used + cost, updatedAtMs: t })
    })
  }
  return { consume }
}

module.exports = { makeRateLimiter, LIMITS }
