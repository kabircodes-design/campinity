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
 *
 * ENTITY PICTURES (final product pass): the same review also covers the
 * square profile picture of a Community / Club (target 'communityIcon';
 * clubs are communities with type 'official_club') and of a Group chat
 * (target 'groupAvatar'). Differences from a student's own photo:
 *  - data.entityId names the community / group; the submitter must be its
 *    manager (community: ownerId or admins; group: an admin who is still a
 *    participant) and not suspended — checked at submit AND again at approval
 *    (a demoted submitter's picture is not published).
 *  - One pending picture per ENTITY (any manager's new one replaces it).
 *    Status: {communities|chats}/{entityId}/photoReview/status (readable by the
 *    community's managers / the group's members, never writable by clients).
 *    Kept under the entity so the rules can authorize a read from the path even
 *    before the document exists: a listen on a missing doc must read as "no
 *    status", never be DENIED — repeated denied listens tripped the Firestore
 *    SDK's INTERNAL ASSERTION (ID ca9/b815) on the Galaxy A15 and blanked the app.
 *  - Until an Admin approves, the entity keeps its current approved picture
 *    (or the default avatar); a rejected or cancelled picture never replaces it.
 *  - Approve publishes: community -> communityIcons/{id}/... (download-token
 *    URL, same visibility as the old communities/{id}/ files) into
 *    community.icon; group -> chatMedia/{chatId}/{submitterUid}/... (private
 *    chat media, only members can read it) into chat.groupAvatar. Clients can
 *    no longer set either field to anything but '' (remove) — firestore.rules.
 */
const QUARANTINE_PREFIX = 'quarantine/profilePhotos/'
const REVIEW_PREFIX = 'photoReviews/'
const FINAL_PREFIX = 'campusAvatars/'
const USER_TARGETS = ['photo', 'campusAvatar']
const ENTITY_TARGETS = {
  communityIcon: { kind: 'community', collection: 'communities', field: 'icon' },
  groupAvatar: { kind: 'group', collection: 'chats', field: 'groupAvatar' }
}
const TARGETS = [...USER_TARGETS, ...Object.keys(ENTITY_TARGETS)]
const COMMUNITY_FINAL_PREFIX = 'communityIcons/'
const ENTITY_ID = /^[A-Za-z0-9_-]{1,128}$/
const STATUSES = ['pending', 'approved', 'rejected', 'cancelled']
const MAX_BYTES = 10 * 1024 * 1024
const IMAGE_TYPES = /^image\/(jpeg|jpg|png|webp|heic|heif|gif)$/i
const CLAIM_TTL_MS = 2 * 60 * 1000 // a crashed approval releases its claim after this
const REASON_MIN = 3
const REASON_MAX = 300

function makePhotoReview({ db, bucket, FieldValue, HttpsError, limiter, limits, storageHost = 'https://firebasestorage.googleapis.com', randomUUID = () => require('crypto').randomUUID(), now = () => Date.now(), log = console }) {
  const subs = () => db.collection('profilePhotoSubmissions')
  const isEntity = (target) => Boolean(ENTITY_TARGETS[target])
  const userStatusRef = (uid, target) => db.collection('profilePhotoStatus').doc(`${uid}_${target}`)
  const entityStatusRef = (target, entityId) => db.collection(ENTITY_TARGETS[target].collection).doc(entityId).collection('photoReview').doc('status')
  // The current-status document for a submission (or a would-be submission).
  const statusRef = (uid, target, entityId) => (isEntity(target) ? entityStatusRef(target, entityId) : userStatusRef(uid, target))
  const cleanEntityId = (target, id) => {
    if (!isEntity(target)) return null
    if (typeof id !== 'string' || !ENTITY_ID.test(id)) throw fail('invalid-argument', 'Missing community or group.')
    return id
  }
  /**
   * The entity and whether `uid` may manage its picture. Reads inside a
   * transaction when `tx` is given. Never invents roles: community managers
   * are its ownerId + admins (storage.rules isCommunityManager); group
   * managers are the chat's admins who are still participants. A suspended
   * account manages nothing (firestore.rules notSuspended).
   */
  async function managedEntity(target, entityId, uid, tx) {
    const ref = db.collection(ENTITY_TARGETS[target].collection).doc(entityId)
    const userRef = db.collection('users').doc(uid)
    const [snap, userSnap] = tx ? [await tx.get(ref), await tx.get(userRef)] : await Promise.all([ref.get(), userRef.get()])
    if (!snap.exists) return { exists: false }
    const d = snap.data()
    if (userSnap.exists && userSnap.data().moderationStatus === 'suspended') return { exists: true, allowed: false, ref, data: d }
    const allowed = target === 'communityIcon'
      ? d.ownerId === uid || (Array.isArray(d.admins) && d.admins.includes(uid))
      : d.type === 'group' && Array.isArray(d.admins) && d.admins.includes(uid) && Array.isArray(d.participants) && d.participants.includes(uid)
    return { exists: true, allowed, ref, data: d }
  }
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
    const entityId = cleanEntityId(target, request && request.data && request.data.entityId)
    if (typeof quarantinePath !== 'string' || !quarantinePath.startsWith(`${QUARANTINE_PREFIX}${uid}/`) ||
        quarantinePath.includes('..') || quarantinePath.slice(`${QUARANTINE_PREFIX}${uid}/`.length).includes('/')) {
      throw fail('permission-denied', "That file doesn't belong to you.")
    }
    if (entityId) {
      const e = await managedEntity(target, entityId, uid)
      if (!e.exists) throw fail('not-found', target === 'groupAvatar' ? 'This group no longer exists.' : 'This community no longer exists.')
      if (!e.allowed) throw fail('permission-denied', target === 'groupAvatar' ? 'Only group admins can change the group photo.' : 'Only the owner or an admin can change this picture.')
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
      const st = await tx.get(statusRef(uid, target, entityId))
      const prevId = st.exists && st.data().status === 'pending' ? st.data().submissionId : null
      const prev = prevId ? await tx.get(subs().doc(prevId)) : null
      if (prev && prev.exists && prev.data().status === 'pending') {
        tx.update(prev.ref, { status: 'cancelled', cancelReason: 'replaced', closedAt: FieldValue.serverTimestamp() })
        // Phase 2E (F7): a submission on legal hold keeps its private review image.
        replacedPath = prev.data().legalHold === true ? null : prev.data().reviewPath
      }
      const entity = entityId ? { entityKind: ENTITY_TARGETS[target].kind, entityId } : {}
      tx.set(subRef, { uid, target, ...entity, status: 'pending', reviewPath, contentType, size, createdAt: FieldValue.serverTimestamp() })
      tx.set(statusRef(uid, target, entityId), { uid, target, ...entity, status: 'pending', submissionId: subRef.id, rejectionReason: null, updatedAt: FieldValue.serverTimestamp() })
    })
    if (replacedPath) await safeDelete(replacedPath)
    return { submissionId: subRef.id, status: 'pending' }
  }

  async function cancel(request) {
    const uid = request && request.auth && request.auth.uid
    if (!uid) throw fail('unauthenticated', 'You need to be signed in.')
    const target = cleanTarget(request && request.data && request.data.target)
    const entityId = cleanEntityId(target, request && request.data && request.data.entityId)
    if (entityId) {
      // any current manager may withdraw the entity's pending picture
      const e = await managedEntity(target, entityId, uid)
      if (!e.exists || !e.allowed) throw fail('permission-denied', 'Only a manager can withdraw this picture.')
    }
    let removePath = null
    const result = await db.runTransaction(async (tx) => {
      const st = await tx.get(statusRef(uid, target, entityId))
      if (!st.exists || st.data().status !== 'pending') return { status: st.exists ? st.data().status : 'none' }
      const sub = await tx.get(subs().doc(st.data().submissionId))
      const mine = entityId ? sub.exists && sub.data().entityId === entityId && sub.data().target === target : sub.exists && sub.data().uid === uid
      if (!mine) return { status: 'none' }
      if (sub.data().status !== 'pending') throw fail('failed-precondition', 'This photo is being reviewed right now. Try again in a moment.')
      tx.update(sub.ref, { status: 'cancelled', cancelReason: 'by-user', closedAt: FieldValue.serverTimestamp() })
      tx.set(statusRef(uid, target, entityId), { status: 'cancelled', rejectionReason: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
      removePath = sub.data().legalHold === true ? null : sub.data().reviewPath // F7: kept while on legal hold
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
      let entity = null
      if (isEntity(s.target) && s.entityId) {
        const e = await db.collection(ENTITY_TARGETS[s.target].collection).doc(s.entityId).get()
        const ed = e.exists ? e.data() : {}
        entity = s.target === 'communityIcon'
          ? { kind: ed.type === 'official_club' ? 'club' : 'community', id: s.entityId, exists: e.exists, name: ed.name || '', handle: ed.handle || '', privacy: ed.privacy || 'public', membersCount: ed.membersCount || 0, hasCurrentPicture: Boolean(ed.icon) }
          : { kind: 'group', id: s.entityId, exists: e.exists, name: ed.groupName || '', privacy: 'private', membersCount: Array.isArray(ed.participants) ? ed.participants.length : 0, hasCurrentPicture: Boolean(ed.groupAvatar) }
      }
      return {
        id: d.id,
        uid: s.uid,
        target: s.target,
        status: s.status,
        createdAtMs: s.createdAt && s.createdAt.toMillis ? s.createdAt.toMillis() : null,
        reviewedAtMs: s.reviewedAt && s.reviewedAt.toMillis ? s.reviewedAt.toMillis() : null,
        rejectionReason: s.rejectionReason || null,
        cancelReason: s.cancelReason || null,
        legalHold: s.legalHold === true,
        legalHoldReason: s.legalHold === true ? (s.legalHoldReason || null) : null,
        size: s.size || null,
        entity,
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
          s.reviewPath !== `${REVIEW_PREFIX}${s.uid}/${snap.id}.jpg` ||
          (isEntity(s.target) && (typeof s.entityId !== 'string' || !ENTITY_ID.test(s.entityId)))) {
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
    // Phase 2E (F7): set inside each decision transaction from the fresh read.
    // A submission on legal hold keeps its private review image after the
    // decision (the record already stays); otherwise it's deleted as before.
    let heldAtDecision = false
    const removeReviewCopy = () => (heldAtDecision ? Promise.resolve() : safeDelete(sub.reviewPath))

    // Community / Club / Group picture. The entity keeps its current picture
    // until this commits; a vanished entity, or a submitter who is no longer a
    // manager, cancels the submission instead of publishing it.
    async function approveEntity(sub) {
      const cfg = ENTITY_TARGETS[sub.target]
      const closeAs = async (reason) => {
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(subRef)
          const st = await tx.get(statusRef(sub.uid, sub.target, sub.entityId))
          if (!snap.exists || snap.data().claimId !== claimId) throw fail('aborted', 'The review was interrupted. Please try again.')
          heldAtDecision = snap.data().legalHold === true
          tx.update(subRef, { status: 'cancelled', cancelReason: reason, closedAt: FieldValue.serverTimestamp(), claimId: FieldValue.delete(), claimedAtMs: FieldValue.delete() })
          if (st.exists && st.data().submissionId === sub.id) tx.set(st.ref, { status: 'cancelled', rejectionReason: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
        })
        await removeReviewCopy()
        return { status: 'cancelled', reason, uid: sub.uid, target: sub.target, entityId: sub.entityId }
      }
      const pre = await managedEntity(sub.target, sub.entityId, sub.uid)
      if (!pre.exists) return closeAs('entity-deleted')
      if (!pre.allowed) return closeAs('submitter-not-manager')

      const src = bucket().file(sub.reviewPath)
      const [exists] = await src.exists()
      if (!exists) throw fail('failed-precondition', 'The photo file is missing; ask them to submit it again.')
      const finalPath = sub.target === 'communityIcon'
        ? `${COMMUNITY_FINAL_PREFIX}${sub.entityId}/${now()}-${sub.id}.jpg`
        : `chatMedia/${sub.entityId}/${sub.uid}/${now()}-groupAvatar-${sub.id}.jpg`
      await src.copy(bucket().file(finalPath))
      publishedPath = finalPath
      let value = finalPath // group: a private-media PATH (members get short-lived URLs)
      if (sub.target === 'communityIcon') {
        const token = randomUUID()
        await bucket().file(finalPath).setMetadata({ metadata: { firebaseStorageDownloadTokens: token } })
        value = `${storageHost}/v0/b/${bucket().name}/o/${encodeURIComponent(finalPath)}?alt=media&token=${token}`
      }
      const outcome = await db.runTransaction(async (tx) => {
        const snap = await tx.get(subRef)
        const st = await tx.get(statusRef(sub.uid, sub.target, sub.entityId))
        const e = await managedEntity(sub.target, sub.entityId, sub.uid, tx)
        if (!snap.exists || snap.data().claimId !== claimId) throw fail('aborted', 'The review was interrupted. Please try again.')
        if (!e.exists || !e.allowed) return 'gone'
        heldAtDecision = snap.data().legalHold === true
        tx.update(subRef, { status: 'approved', finalPath, finalUrl: value, reviewedAt: FieldValue.serverTimestamp(), claimId: FieldValue.delete(), claimedAtMs: FieldValue.delete() })
        tx.update(e.ref, { [cfg.field]: value, [`${cfg.field}UpdatedAt`]: FieldValue.serverTimestamp() })
        if (st.exists && st.data().submissionId === sub.id) tx.set(st.ref, { status: 'approved', rejectionReason: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
        return 'ok'
      })
      if (outcome === 'gone') {
        await safeDelete(finalPath)
        publishedPath = null
        const again = await managedEntity(sub.target, sub.entityId, sub.uid)
        return closeAs(!again.exists ? 'entity-deleted' : 'submitter-not-manager')
      }
      publishedPath = null // committed: keep the published file
      await removeReviewCopy()
      return { status: 'approved', uid: sub.uid, target: sub.target, entityId: sub.entityId, finalUrl: value }
    }

    try {
      if (decision === 'rejected') {
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(subRef)
          const st = await tx.get(statusRef(sub.uid, sub.target, sub.entityId))
          if (!snap.exists || snap.data().claimId !== claimId) throw fail('aborted', 'The review was interrupted. Please try again.')
          heldAtDecision = snap.data().legalHold === true
          tx.update(subRef, { status: 'rejected', rejectionReason: why, reviewedAt: FieldValue.serverTimestamp(), claimId: FieldValue.delete(), claimedAtMs: FieldValue.delete() })
          if (st.exists && st.data().submissionId === sub.id) {
            tx.set(st.ref, { status: 'rejected', rejectionReason: why, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
          }
        })
        await removeReviewCopy()
        return { status: 'rejected', uid: sub.uid, target: sub.target }
      }

      if (isEntity(sub.target)) return await approveEntity(sub)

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
        heldAtDecision = snap.data().legalHold === true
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
      await removeReviewCopy()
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

module.exports = { makePhotoReview, QUARANTINE_PREFIX, REVIEW_PREFIX, FINAL_PREFIX, COMMUNITY_FINAL_PREFIX, TARGETS, ENTITY_TARGETS }
