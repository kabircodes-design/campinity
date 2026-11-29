/**
 * Server-side account deletion (callable `deleteMyAccount`).
 *
 * Replaces the old client-side cascade, which could never finish: its
 * comment cleanup used a collection-group query no rule allows, and its chat
 * cleanup tried to delete OTHER people's messages, which the rules (rightly)
 * forbid. It also stopped half-way, after deleting posts, leaving a
 * half-deleted account that could still sign in.
 *
 * Runs with the Admin SDK, so it never depends on client rules. Every step is
 * idempotent and the whole run can be retried: a job record in
 * accountDeletions/{uid} (server-only) tracks status, attempts, the last
 * failed step and a lease so two runs can't overlap. The Firebase Auth user
 * is deleted LAST, so a failed run leaves the person signed in and able to
 * retry.
 *
 * DELETION POLICY (explicit; documented for the Privacy Policy)
 *   Deleted — the person's own data:
 *     profile and everything under users/{uid} (notifications, blocked
 *     users, close friends, notice reads, private data, achievement
 *     submissions, verified achievements); username reservations; posts
 *     (with the comment threads under them); their comments on other posts;
 *     their likes; follows in both directions; stories, story likes, story
 *     views they made and views of their stories; Marketplace and Lost &
 *     Found listings; saved items and collections; Radar location;
 *     presence; points, badges and XP log; campus-verification requests;
 *     1:1 call signalling records; email-verification tokens; every file
 *     they uploaded (profile/cover photos, quarantined uploads, campus
 *     avatars, verification documents, achievement certificates, post
 *     images/documents, campus documents, listing photos, story media, chat
 *     media), except a group photo still in use by a group.
 *   Chats — other people's history is preserved:
 *     their OWN messages are deleted (same as "delete for everyone");
 *     other participants' messages are untouched.
 *     1:1 chat: kept for the other person, marked deletedParticipants
 *     (no new messages can be sent to a deleted account); removed entirely
 *     once every participant has deleted their account. A message request
 *     they sent that was never accepted is removed entirely.
 *     Group chat: they leave the group; if no admin remains, the longest-
 *     listed remaining member becomes admin; an empty group is removed.
 *     Group calls: they are removed from the participant list.
 *   Communities: they leave every community. A community they own passes to
 *     an admin, else a moderator, else another member; a community with no
 *     other members is removed (its members, join requests and handle;
 *     posts other people made in it are not touched).
 *   Kept under a LEGAL HOLD (Phase 2D): a campus-verification request an
 *     Admin placed on legal hold, and its files, stay until the hold is
 *     released; releasing it then completes this deletion (legalHolds.js).
 *     Marked ownerAccountDeletedAtMs and audit-logged. [Policy wording for
 *     the Privacy Policy is pending legal approval — LEGAL_DECISIONS_REGISTER D9.]
 *   Kept — needed for safety/moderation, with the person de-identified:
 *     reports they filed (reporterUid removed, reporterDeleted: true);
 *     reports about them and admin audit logs (moderationActions).
 *   Not touched — other people's records: notifications in other people's
 *     inboxes, other people's posts/comments/messages.
 */

const { verificationFiles } = require('./legalHolds.js')

const RECENT_AUTH_MS = 5 * 60 * 1000
const LEASE_MS = 9 * 60 * 1000
const PAGE = 300

const STORAGE_PREFIXES = (uid) => [
  `profileImages/${uid}`,
  `studentIds/${uid}`,
  `verificationDocuments/${uid}/`,
  `achievementCertificates/${uid}/`,
  `campusAvatars/${uid}/`,
  `quarantine/profilePhotos/${uid}/`,
  `postImages/${uid}/`,
  `postDocuments/${uid}/`,
  `campusDocuments/${uid}/`,
  `products/${uid}/`,
  `brandLogos/${uid}/`,
  `brandEvidence/${uid}/`,
  `lostFound/${uid}/`,
  `stories/${uid}/`
]

function makeAccountDeletion({ db, bucket, auth, FieldValue, HttpsError, now = () => Date.now(), log = () => {} }) {
  const col = (name) => db.collection(name)

  /**
   * Deletes every doc a query returns, page by page (the query must stop
   * matching deleted docs). `counterFor(doc)` may return { ref, field } to
   * decrement in the SAME batch — applied only if that doc still exists, so a
   * counter on an already-deleted profile/post never recreates it or fails
   * the batch.
   */
  async function deleteAll(query, counterFor) {
    let total = 0
    for (;;) {
      const snap = await query.limit(PAGE).get()
      if (snap.empty) return total
      const counters = counterFor ? snap.docs.map((d) => counterFor(d)) : []
      const targets = counters.filter(Boolean)
      // Current counter values of the target docs that still exist; a counter
      // is only decremented while it is above zero (never goes negative).
      const remaining = new Map()
      if (targets.length) {
        const refs = Array.from(new Map(targets.map((t) => [t.ref.path, t.ref])).values())
        const docs = await db.getAll(...refs)
        docs.forEach((s) => s.exists && remaining.set(s.ref.path, s.data()))
      }
      const batch = db.batch()
      snap.docs.forEach((d, i) => {
        batch.delete(d.ref)
        const c = counters[i]
        const data = c && remaining.get(c.ref.path)
        if (data && Number(data[c.field]) > 0) {
          batch.update(c.ref, { [c.field]: FieldValue.increment(-1) })
          data[c.field] = Number(data[c.field]) - 1 // several decrements to one doc in a page
        }
      })
      await batch.commit()
      total += snap.size
      if (snap.size < PAGE) return total
    }
  }

  async function deleteFiles(prefix, keep = () => false) {
    if (!bucket) return 0
    const [files] = await bucket.getFiles({ prefix })
    let n = 0
    for (const f of files) {
      if (keep(f.name)) continue
      await f.delete({ ignoreNotFound: true })
      n++
    }
    return n
  }

  /**
   * Phase 2D (F6): verification records on a LEGAL HOLD are never deleted by
   * account deletion. Each record is checked and deleted in its own
   * transaction, so a hold placed while the deletion runs still wins. A held
   * record is kept and marked ownerAccountDeletedAtMs, with one audit-log
   * entry (written once, also on retries). When an Admin later releases the
   * hold, legalHolds.js completes the deletion of that record and its files.
   * Returns the ids kept.
   */
  async function deleteVerificationRequestsExceptHeld(uid) {
    const snap = await col('verificationRequests').where('uid', '==', uid).get()
    const kept = []
    for (const d of snap.docs) {
      const held = await db.runTransaction(async (tx) => {
        const s = await tx.get(d.ref)
        if (!s.exists) return false
        if (s.data().legalHold !== true) {
          tx.delete(d.ref)
          return false
        }
        if (!s.data().ownerAccountDeletedAtMs) {
          tx.update(d.ref, { ownerAccountDeletedAtMs: now() })
          tx.set(col('moderationActions').doc(), {
            adminUid: null,
            action: 'account_deletion_kept_for_legal_hold',
            targetType: 'verification',
            targetId: d.id,
            targetUid: uid,
            reportId: null,
            reason: 'The owner deleted their account while this record was on legal hold. Kept until the hold is released.',
            viaAdminSession: false,
            createdAt: FieldValue.serverTimestamp()
          })
        }
        return true
      })
      if (held) kept.push(d.id)
    }
    return kept
  }

  /** Storage paths of this user's verification files referenced by held records. */
  async function heldVerificationFiles(uid) {
    const snap = await col('verificationRequests').where('uid', '==', uid).get()
    return new Set(snap.docs.filter((d) => d.data().legalHold === true).flatMap((d) => verificationFiles(d.data())))
  }

  // ---------------------------------------------------------------- steps
  const steps = [
    ['chats', async (uid, out) => {
      const chats = await col('chats').where('participants', 'array-contains', uid).get()
      for (const chat of chats.docs) {
        const data = chat.data()
        const isGroup = data.type === 'group'
        // 1. Their own messages only.
        out.messages += await deleteAll(chat.ref.collection('messages').where('senderId', '==', uid))
        await chat.ref.collection('typing').doc(uid).delete().catch(() => {})
        // 2. Their chat media, except a group photo still shown to the group.
        const avatar = typeof data.groupAvatar === 'string' ? data.groupAvatar : ''
        out.files += await deleteFiles(`chatMedia/${chat.id}/${uid}/`, (name) => avatar && (avatar === name || avatar.includes(encodeURIComponent(name))))
        const blankPreview = data.lastSenderId === uid ? { lastMessage: '', lastMessagePreview: '', lastSenderId: null } : {}

        if (isGroup) {
          let removeWhole = false
          await db.runTransaction(async (tx) => {
            const snap = await tx.get(chat.ref)
            if (!snap.exists) return
            const d = snap.data()
            const participants = (d.participants || []).filter((p) => p !== uid)
            if (!participants.length) { removeWhole = true; return }
            let admins = (d.admins || []).filter((a) => a !== uid && participants.includes(a))
            if (!admins.length) admins = [participants[0]]
            tx.update(chat.ref, { participants, admins, ...blankPreview, updatedAt: FieldValue.serverTimestamp() })
          })
          if (removeWhole) {
            await db.recursiveDelete(chat.ref)
            out.files += await deleteFiles(`chatMedia/${chat.id}/`)
          }
          continue
        }

        // 1:1 chat / message request.
        const pendingFromThem = data.status === 'pending' && data.requestedBy === uid
        const deleted = new Set([...(data.deletedParticipants || []), uid])
        const everyoneGone = (data.participants || []).every((p) => deleted.has(p))
        if (pendingFromThem || everyoneGone) {
          await db.recursiveDelete(chat.ref)
          out.files += await deleteFiles(`chatMedia/${chat.id}/`)
        } else {
          await chat.ref.update({ deletedParticipants: FieldValue.arrayUnion(uid), ...blankPreview })
        }
      }
      // Group calls: drop them from the roster and their participant record.
      const calls = await col('groupCalls').where('participantUids', 'array-contains', uid).get()
      for (const c of calls.docs) {
        await c.ref.collection('participants').doc(uid).delete().catch(() => {})
        await c.ref.update({ participantUids: FieldValue.arrayRemove(uid) })
      }
    }],

    ['posts', async (uid, out) => {
      for (;;) {
        const snap = await col('posts').where('userId', '==', uid).limit(50).get()
        if (snap.empty) break
        for (const p of snap.docs) await db.recursiveDelete(p.ref)
        out.posts += snap.size
      }
      // Their comments on other people's posts (+ the parent's counter, atomically).
      out.comments += await deleteAll(db.collectionGroup('comments').where('userId', '==', uid), (d) =>
        d.ref.parent.parent ? { ref: d.ref.parent.parent, field: 'commentsCount' } : null
      )
      // Their likes.
      for (;;) {
        const liked = await col('posts').where('likedBy', 'array-contains', uid).limit(PAGE).get()
        if (liked.empty) break
        const batch = db.batch()
        liked.docs.forEach((d) => batch.update(d.ref, Number(d.data().likesCount) > 0 ? { likedBy: FieldValue.arrayRemove(uid), likesCount: FieldValue.increment(-1) } : { likedBy: FieldValue.arrayRemove(uid) }))
        await batch.commit()
        if (liked.size < PAGE) break
      }
    }],

    ['follows', async (uid, out) => {
      out.follows += await deleteAll(col('follows').where('followerId', '==', uid), (d) =>
        d.data().followingId ? { ref: col('users').doc(d.data().followingId), field: 'followersCount' } : null
      )
      out.follows += await deleteAll(col('follows').where('followingId', '==', uid), (d) =>
        d.data().followerId ? { ref: col('users').doc(d.data().followerId), field: 'followingCount' } : null
      )
    }],

    ['stories', async (uid, out) => {
      for (;;) {
        const snap = await col('stories').where('userId', '==', uid).limit(50).get()
        if (snap.empty) break
        for (const s of snap.docs) {
          await deleteAll(col('storyViews').where('storyId', '==', s.id))
          await deleteAll(col('storyLikes').where('storyId', '==', s.id))
          await deleteAll(col('storyReactions').where('storyId', '==', s.id))
          await db.recursiveDelete(s.ref)
          out.stories++
        }
      }
      await deleteAll(col('storyLikes').where('uid', '==', uid))
      await deleteAll(col('storyReactions').where('uid', '==', uid))
      await deleteAll(col('storyViews').where('viewerUid', '==', uid))
    }],

    ['listings', async (uid, out) => {
      out.listings += await deleteAll(col('products').where('sellerId', '==', uid))
      // Marketplace: seller profile, brand application + brand store, and the
      // enquiry/view records about their listings and the ones they made.
      for (const ref of [col('sellerProfiles').doc(uid), col('brandApplications').doc(uid), col('brands').doc(uid)]) await ref.delete()
      await deleteAll(col('marketplaceEnquiries').where('sellerId', '==', uid))
      await deleteAll(col('marketplaceEnquiries').where('buyerUid', '==', uid))
      await deleteAll(col('productViews').where('sellerId', '==', uid))
      await deleteAll(col('productViews').where('viewerUid', '==', uid))
      out.listings += await deleteAll(col('lostFound').where('createdBy', '==', uid))
      await db.recursiveDelete(col('savedItems').doc(uid))
      await db.recursiveDelete(col('savedCollections').doc(uid))
    }],

    ['communities', async (uid, out) => {
      const owned = await col('communities').where('ownerId', '==', uid).get()
      for (const c of owned.docs) {
        const d = c.data()
        let heir = [...(d.admins || []), ...(d.moderators || [])].find((x) => x && x !== uid) || null
        if (!heir) {
          const members = await col('communityMembers').where('communityId', '==', c.id).limit(20).get()
          heir = members.docs.map((m) => m.data().uid).find((x) => x && x !== uid) || null
        }
        if (heir) {
          await c.ref.update({ ownerId: heir, admins: Array.from(new Set([...(d.admins || []).filter((a) => a !== uid), heir])), moderators: (d.moderators || []).filter((m) => m !== uid && m !== heir) })
          out.communitiesTransferred++
        } else {
          await deleteAll(col('communityMembers').where('communityId', '==', c.id))
          await deleteAll(col('communityRequests').where('communityId', '==', c.id))
          if (d.handle) await col('communityHandles').doc(String(d.handle).toLowerCase()).delete().catch(() => {})
          out.files += await deleteFiles(`communities/${c.id}/`)
          await db.recursiveDelete(c.ref)
          out.communitiesRemoved++
        }
      }
      const memberships = await col('communityMembers').where('uid', '==', uid).get()
      for (const m of memberships.docs) {
        const communityRef = col('communities').doc(m.data().communityId)
        await db.runTransaction(async (tx) => {
          const [mem, com] = await Promise.all([tx.get(m.ref), tx.get(communityRef)])
          if (!mem.exists) return
          tx.delete(m.ref)
          // (an owned community was already handed over or removed above)
          if (com.exists) {
            const cd = com.data()
            tx.update(communityRef, {
              membersCount: Math.max(0, Number(cd.membersCount || 0) - 1),
              admins: (cd.admins || []).filter((a) => a !== uid),
              moderators: (cd.moderators || []).filter((x) => x !== uid)
            })
          }
        })
      }
      await deleteAll(col('communityRequests').where('uid', '==', uid))
    }],

    ['activity', async (uid, out) => {
      await Promise.all(['radarLocations', 'presence', 'turnRateLimits', 'emailVerificationRateLimits', 'emailVerificationActiveTokens'].map((c) => col(c).doc(uid).delete().catch(() => {})))
      await db.recursiveDelete(col('userProgress').doc(uid))
      await db.recursiveDelete(col('userBadges').doc(uid))
      await db.recursiveDelete(col('xpLog').doc(uid))
      await deleteAll(col('emailVerificationTokens').where('uid', '==', uid))
      out.retainedUnderLegalHold = await deleteVerificationRequestsExceptHeld(uid)
      for (const field of ['callerUid', 'calleeUid']) {
        const calls = await col('calls').where(field, '==', uid).get()
        for (const c of calls.docs) await db.recursiveDelete(c.ref)
      }
      // Keep reports for safety, but de-identify the reporter.
      for (;;) {
        const reports = await col('reports').where('reporterUid', '==', uid).limit(PAGE).get()
        if (reports.empty) break
        const batch = db.batch()
        reports.docs.forEach((r) => batch.update(r.ref, { reporterUid: null, reporterDeleted: true }))
        await batch.commit()
        if (reports.size < PAGE) break
      }
    }],

    ['files', async (uid, out) => {
      // Files of verification records kept under a legal hold stay (F6).
      const keep = await heldVerificationFiles(uid)
      for (const prefix of STORAGE_PREFIXES(uid)) out.files += await deleteFiles(prefix, (name) => keep.has(name))
    }],

    ['profile', async (uid) => {
      await deleteAll(col('usernames').where('uid', '==', uid))
      await db.recursiveDelete(col('users').doc(uid))
    }],

    ['auth', async (uid) => {
      try {
        await auth.deleteUser(uid)
      } catch (err) {
        if (err && (err.code === 'auth/user-not-found' || /no user record/i.test(err.message || ''))) return
        throw err
      }
    }]
  ]

  async function run(uid) {
    const jobRef = col('accountDeletions').doc(uid)
    // "completed" is only trusted while the sign-in account is really gone
    // (a retry right after deletion can still carry a valid token). If it
    // still exists, the deletion did not finish: run again (every step is
    // idempotent). Any lookup error other than "not found" also re-runs.
    const authGone = await Promise.resolve()
      .then(() => auth.getUser(uid))
      .then(() => false, (err) => Boolean(err && err.code === 'auth/user-not-found'))
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(jobRef)
      const job = snap.exists ? snap.data() : null
      if (job && job.status === 'completed' && authGone) return 'completed'
      if (job && job.status === 'running' && job.leaseUntilMs > now()) return 'busy'
      tx.set(jobRef, {
        uid,
        status: 'running',
        attempts: (job && job.attempts ? job.attempts : 0) + 1,
        startedAt: job && job.startedAt ? job.startedAt : FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        leaseUntilMs: now() + LEASE_MS,
        completedSteps: [],
        lastError: null
      }, { merge: true })
      return 'claimed'
    })
    if (claimed === 'completed') return { ok: true, alreadyCompleted: true }
    if (claimed === 'busy') throw new HttpsError('aborted', 'Your account is already being deleted. Please wait a minute and try again.')

    const out = { messages: 0, posts: 0, comments: 0, follows: 0, stories: 0, listings: 0, communitiesTransferred: 0, communitiesRemoved: 0, files: 0, retainedUnderLegalHold: [] }
    for (const [name, step] of steps) {
      try {
        await step(uid, out)
        await jobRef.update({ completedSteps: FieldValue.arrayUnion(name), updatedAt: FieldValue.serverTimestamp(), leaseUntilMs: now() + LEASE_MS })
      } catch (err) {
        log('account deletion step failed', { uid, step: name, code: err && err.code, message: err && err.message })
        await jobRef.update({ status: 'failed', leaseUntilMs: 0, lastError: { step: name, message: String((err && err.message) || err).slice(0, 300), at: FieldValue.serverTimestamp() }, updatedAt: FieldValue.serverTimestamp() }).catch(() => {})
        throw new HttpsError('internal', 'Account deletion did not finish. Nothing has been lost; please try again to complete it.', { step: name, retryable: true })
      }
    }
    // The server-only job record keeps everything, including which records a
    // legal hold kept. The response to the user's app doesn't name held
    // records: whether and how to tell the user is a legal decision (D9).
    await jobRef.update({ status: 'completed', completedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), leaseUntilMs: 0, counts: out })
    const { retainedUnderLegalHold, ...counts } = out
    return { ok: true, counts }
  }

  /** Callable handler. Requires a sign-in within the last 5 minutes. */
  async function handle(request) {
    const uid = request.auth && request.auth.uid
    if (!uid) throw new HttpsError('unauthenticated', 'You need to be signed in.')
    const authTimeMs = Number(request.auth.token && request.auth.token.auth_time) * 1000
    if (!authTimeMs || now() - authTimeMs > RECENT_AUTH_MS) {
      throw new HttpsError('failed-precondition', 'For your security, confirm your password again and retry.', { reason: 'requires-recent-login' })
    }
    return run(uid)
  }

  return { handle, run, _internal: { steps: steps.map(([n]) => n), STORAGE_PREFIXES } }
}

module.exports = { makeAccountDeletion, RECENT_AUTH_MS }
