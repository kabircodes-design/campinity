/**
 * Profile-photo MANUAL REVIEW (Phase 4A, replaces the OpenAI provider path —
 * no external service, no API key). Every new profile photo or selfie-based
 * campus avatar (Edit Profile, onboarding, CampusAvatarFlow) is reviewed by an
 * Admin before it can appear anywhere.
 *
 * Flow
 *  1. The student uploads to quarantine/profilePhotos/{uid}/… (owner-only).
 *  2. submit(): the server validates the path and file, COPIES it to the
 *     server-only photoReviews/{uid}/{submissionId}.jpg (no client can read or
 *     write it — so the student can't swap the image after submitting) and
 *     deletes the student's quarantine copy. One pending submission per
 *     (student, target): a new one replaces (cancels) the previous pending one.
 *  3. The Admin (device-bound session, onAdminCall) lists the queue, previews
 *     the server copy as a data URL, and approves or rejects (reason required).
 *  4. Approve: the submission is first CLAIMED in a transaction (pending ->
 *     reviewing), so a double click, a second Admin, a replay or a cancel can't
 *     race it; the server copies the reviewed file to campusAvatars/{uid}/…
 *     and, in a second transaction, writes the profile (avatar or
 *     campusAvatarUrl) — never the client. Reject/cancel delete the review copy.
 *
 * Collections (server-written only; firestore.rules lets students READ only
 * their own): profilePhotoSubmissions/{id} (full history for the Admin) and
 * profilePhotoStatus/{uid}_{target} (the student's current status).
 */
const QUARANTINE_PREFIX = 'quarantine/profilePhotos/'
const REVIEW_PREFIX = 'photoReviews/'
const FINAL_PREFIX = 'campusAvatars/'
const TARGETS = ['photo', 'campusAvatar']
const STATUSES = ['pending', 'approved', 'rejected', 'cancelled']
const MAX_BYTES = 10 * 1024 * 1024
const IMAGE_TYPES = /^image\/(jpeg|jpg|png|webp|heic|heif|gif)$/i
const CLAIM_TTL_MS = 2 * 60 * 1000 // a crashed approval releases its claim after this
const REASON_MIN = 3
const REASON_MAX = 300

function makePhotoReview({ db, bucket, FieldValue, HttpsError, limiter, limits, storageHost = 'https://firebasestorage.googleapis.com', randomUUID = () => require('crypto').randomUUID(), now = () => Date.now(), log = console }) {
  const subs = () => db.collection('profilePhotoSubmissions')
  const statusRef = (uid, target) => db.collection('profilePhotoStatus').doc(`${uid}_${target}`)
  const fail = (code, msg, details) => new HttpsError(code, msg, details)
  const cleanTarget = (t) => {
    const target = t === undefined ? 'photo' : t
    if (!TARGETS.includes(target)) throw fail('invalid-argument', 'Unknown photo type.')
    return target
  }
  const safeDelete = (path) => bucket().file(path).delete().catch(() => {})

  // ---------------------------------------------------------------- student
  async function submit(request) {
    const uid = request && request.auth && request.auth.uid
    if (!uid) throw fail('unauthenticated', 'You need to be signed in.')
    const { quarantinePath } = (request && request.data) || {}
    const target = cleanTarget(request && request.data && request.data.target)
    if (typeof quarantinePath !== 'string' || !quarantinePath.startsWith(`${QUARANTINE_PREFIX}${uid}/`) ||
        quarantinePath.includes('..') || quarantinePath.slice(`${QUARANTINE_PREFIX}${uid}/`.length).includes('/')) {
      throw fail('permission-denied', "That file doesn't belong to you.")
    }
    if (limiter && limits) await limiter.consume(`photoModeration_${uid}`, limits.photoModeration)

    const file = bucket().file(quarantinePath)
    const [exists] = await file.exists()
    if (!exists) throw fail('not-found', 'That upload could not be found — please try again.')
    const [meta] = await file.getMetadata()
    const size = Number(meta.size) || 0
    if (size <= 0 || size > MAX_BYTES) throw fail('invalid-argument', 'Photos must be smaller than 10 MB.')
    const contentType = String(meta.contentType || '')
    if (!IMAGE_TYPES.test(contentType)) throw fail('invalid-argument', 'Only photos can be used.')

    const subRef = subs().doc()
    const reviewPath = `${REVIEW_PREFIX}${uid}/${subRef.id}.jpg`
    await file.copy(bucket().file(reviewPath)) // the Admin reviews exactly this server-owned copy
    await file.delete().catch(() => {})

    let replacedPath = null
    await db.runTransaction(async (tx) => {
      const st = await tx.get(statusRef(uid, target))
      const prevId = st.exists && st.data().status === 'pending' ? st.data().submissionId : null
      const prev = prevId ? await tx.get(subs().doc(prevId)) : null
      if (prev && prev.exists && prev.data().status === 'pending') {
        tx.update(prev.ref, { status: 'cancelled', cancelReason: 'replaced', closedAt: FieldValue.serverTimestamp() })
        replacedPath = prev.data().reviewPath
      }
      tx.set(subRef, { uid, target, status: 'pending', reviewPath, contentType, size, createdAt: FieldValue.serverTimestamp() })
      tx.set(statusRef(uid, target), { uid, target, status: 'pending', submissionId: subRef.id, rejectionReason: null, updatedAt: FieldValue.serverTimestamp() })
    })
    if (replacedPath) await safeDelete(replacedPath)
    return { submissionId: subRef.id, status: 'pending' }
  }

  async function cancel(request) {
    const uid = request && request.auth && request.auth.uid
    if (!uid) throw fail('unauthenticated', 'You need to be signed in.')
    const target = cleanTarget(request && request.data && request.data.target)
    let removePath = null
    const result = await db.runTransaction(async (tx) => {
      const st = await tx.get(statusRef(uid, target))
      if (!st.exists || st.data().status !== 'pending') return { status: st.exists ? st.data().status : 'none' }
      const sub = await tx.get(subs().doc(st.data().submissionId))
      if (!sub.exists || sub.data().uid !== uid) return { status: 'none' }
      if (sub.data().status !== 'pending') throw fail('failed-precondition', 'This photo is being reviewed right now. Try again in a moment.')
      tx.update(sub.ref, { status: 'cancelled', cancelReason: 'by-user', closedAt: FieldValue.serverTimestamp() })
      tx.set(statusRef(uid, target), { status: 'cancelled', rejectionReason: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
      removePath = sub.data().reviewPath
      return { status: 'cancelled' }
    })
    if (removePath) await safeDelete(removePath)
    return result
  }

  // ------------------------------------------------------------------ Admin
  // (callers wrap these in requireValidAdminSession — device-bound session)
  async function adminList({ status = 'pending', pageSize = 30 } = {}) {
    if (!STATUSES.includes(status)) throw fail('invalid-argument', 'Unknown status.')
    const limitCount = Math.min(Math.max(Number(pageSize) || 30, 1), 100)
    const snap = await subs().where('status', '==', status).orderBy('createdAt', 'desc').limit(limitCount).get()
    const items = await Promise.all(snap.docs.map(async (d) => {
      const s = d.data()
      const u = await db.collection('users').doc(s.uid).get()
      const p = u.exists ? u.data() : {}
      return {
        id: d.id,
        uid: s.uid,
        target: s.target,
        status: s.status,
        createdAtMs: s.createdAt && s.createdAt.toMillis ? s.createdAt.toMillis() : null,
        reviewedAtMs: s.reviewedAt && s.reviewedAt.toMillis ? s.reviewedAt.toMillis() : null,
        rejectionReason: s.rejectionReason || null,
        cancelReason: s.cancelReason || null,
        size: s.size || null,
        submitter: {
          displayName: p.displayName || p.fullName || '',
          username: p.username || '',
          college: p.college || p.collegeName || '',
          verifiedCampus: p.verifiedCampus === true,
          moderationStatus: p.moderationStatus || null,
          hasCurrentPhoto: Boolean(p.avatar || p.campusAvatarUrl)
        }
      }
    }))
    return { items }
  }

  async function adminPreview({ submissionId } = {}) {
    if (typeof submissionId !== 'string' || !submissionId || submissionId.includes('/')) throw fail('invalid-argument', 'Missing submission.')
    const snap = await subs().doc(submissionId).get()
    if (!snap.exists) throw fail('not-found', 'This submission no longer exists.')
    const s = snap.data()
    const path = s.status === 'approved' ? s.finalPath : s.reviewPath
    if (!path || !['pending', 'approved'].includes(s.status)) return { url: null, status: s.status }
    const f = bucket().file(path)
    const [exists] = await f.exists()
    if (!exists) return { url: null, status: s.status }
    const [buffer] = await f.download()
    return { url: `data:${s.contentType || 'image/jpeg'};base64,${buffer.toString('base64')}`, status: s.status }
  }

  async function adminReview({ submissionId, decision, reason } = {}) {
    if (typeof submissionId !== 'string' || !submissionId || submissionId.includes('/')) throw fail('invalid-argument', 'Missing submission.')
    if (!['approved', 'rejected'].includes(decision)) throw fail('invalid-argument', 'Invalid decision.')
    const why = typeof reason === 'string' ? reason.trim() : ''
    if (decision === 'rejected' && (why.length < REASON_MIN || why.length > REASON_MAX)) {
      throw fail('invalid-argument', `A rejection needs a reason (${REASON_MIN}–${REASON_MAX} characters).`)
    }
    const subRef = subs().doc(submissionId)
    const claimId = randomUUID()

    // 1. Claim: only a PENDING submission (or one whose earlier claim
    //    expired) can be reviewed — no double approval, no replay, no
    //    approving something the student cancelled or replaced.
    const sub = await db.runTransaction(async (tx) => {
      const snap = await tx.get(subRef)
      if (!snap.exists) throw fail('not-found', 'This submission no longer exists.')
      const s = snap.data()
      const staleClaim = s.status === 'reviewing' && (now() - (s.claimedAtMs || 0)) > CLAIM_TTL_MS
      if (s.status !== 'pending' && !staleClaim) throw fail('failed-precondition', `This photo was already ${s.status}.`)
      if (!TARGETS.includes(s.target) || typeof s.reviewPath !== 'string' ||
          s.reviewPath !== `${REVIEW_PREFIX}${s.uid}/${snap.id}.jpg`) {
        throw fail('failed-precondition', 'This submission is malformed.')
      }
      tx.update(subRef, { status: 'reviewing', claimId, claimedAtMs: now() })
      return { ...s, id: snap.id }
    })

    const release = () => db.runTransaction(async (tx) => {
      const snap = await tx.get(subRef)
      if (snap.exists && snap.data().status === 'reviewing' && snap.data().claimId === claimId) {
        tx.update(subRef, { status: 'pending', claimId: FieldValue.delete(), claimedAtMs: FieldValue.delete() })
      }
    }).catch(() => {})

    let publishedPath = null
    try {
      if (decision === 'rejected') {
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(subRef)
          const st = await tx.get(statusRef(sub.uid, sub.target))
          if (!snap.exists || snap.data().claimId !== claimId) throw fail('aborted', 'The review was interrupted. Please try again.')
          tx.update(subRef, { status: 'rejected', rejectionReason: why, reviewedAt: FieldValue.serverTimestamp(), claimId: FieldValue.delete(), claimedAtMs: FieldValue.delete() })
          if (st.exists && st.data().submissionId === sub.id) {
            tx.set(st.ref, { status: 'rejected', rejectionReason: why, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
          }
        })
        await safeDelete(sub.reviewPath)
        return { status: 'rejected', uid: sub.uid, target: sub.target }
      }

      // Approve: publish the reviewed copy, then point the profile at it.
      const src = bucket().file(sub.reviewPath)
      const [exists] = await src.exists()
      if (!exists) throw fail('failed-precondition', 'The photo file is missing; ask the student to submit it again.')
      const finalPath = `${FINAL_PREFIX}${sub.uid}/${now()}-${sub.id}.jpg`
      await src.copy(bucket().file(finalPath))
      publishedPath = finalPath
      const token = randomUUID()
      await bucket().file(finalPath).setMetadata({ metadata: { firebaseStorageDownloadTokens: token } })
      const finalUrl = `${storageHost}/v0/b/${bucket().name}/o/${encodeURIComponent(finalPath)}?alt=media&token=${token}`

      await db.runTransaction(async (tx) => {
        const snap = await tx.get(subRef)
        const st = await tx.get(statusRef(sub.uid, sub.target))
        if (!snap.exists || snap.data().claimId !== claimId) throw fail('aborted', 'The review was interrupted. Please try again.')
        tx.update(subRef, { status: 'approved', finalPath, finalUrl, reviewedAt: FieldValue.serverTimestamp(), claimId: FieldValue.delete(), claimedAtMs: FieldValue.delete() })
        const profile = sub.target === 'campusAvatar'
          ? { campusAvatarUrl: finalUrl, avatarMode: 'avatar', campusAvatarUpdatedAt: new Date(now()).toISOString() }
          : { avatar: finalUrl, avatarMode: 'photo' }
        tx.set(db.collection('users').doc(sub.uid), profile, { merge: true })
        if (st.exists && st.data().submissionId === sub.id) {
          tx.set(st.ref, { status: 'approved', rejectionReason: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
        }
      })
      publishedPath = null // committed: keep the published file
      await safeDelete(sub.reviewPath)
      return { status: 'approved', uid: sub.uid, target: sub.target, finalUrl }
    } catch (err) {
      log.error && log.error('[photoReview] review failed; claim released', { submissionId, message: err && err.message })
      if (publishedPath) await safeDelete(publishedPath) // never leave an unreferenced public copy
      await release()
      throw err
    }
  }

  return { submit, cancel, adminList, adminPreview, adminReview }
}

module.exports = { makePhotoReview, QUARANTINE_PREFIX, REVIEW_PREFIX, FINAL_PREFIX, TARGETS }
