import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import { deleteObject, ref, uploadBytesResumable } from 'firebase/storage'
import { auth, db, storage } from '../firebase/firebase.js'
import { IdPhotoError, prepareIdPhoto } from './idImage.js'

/**
 * THE student-verification pipeline (college/student ID PHOTO, reviewed by
 * hand by the Campinity team). Used by BOTH onboarding
 * (/campus-verification) and the in-app Verify page (/verify-college), so
 * the two can never drift apart again.
 *
 * Request record — the exact shape the deployed Admin review queue reads
 * (adminListVerificationRequests: status == 'pending' ORDER BY createdAt;
 * the review screen opens `documentPath`):
 *   verificationRequests/{id} = { uid, collegeId, status: 'pending',
 *     verificationMethod: 'college_id', documentPath, createdAt: <server>,
 *     reviewedAt: null, reviewedBy: null }
 * The photo lives at verificationDocuments/{uid}/{id}/id-card.jpg
 * (owner-only in storage.rules; admins read it through the Admin SDK). No
 * download URL is ever created or stored.
 *
 * Never approves anything: only the Campinity team's review (Admin SDK) sets
 * users/{uid}.verifiedCampus = true.
 *
 * History: onboarding used to write a different shape (studentIds/{uid}, a
 * permanent download URL, `submittedAt` instead of `createdAt`, no
 * documentPath), which the review queue cannot list or open — those
 * submissions were never reviewed. Such records are reported as
 * `legacyPending` and do not block a new, reviewable submission.
 */

const ts = (v) => (v?.toMillis ? v.toMillis() : 0)

/** A pending request the review queue can actually see and open. */
export function isReviewable(r) {
  return r?.status === 'pending' && typeof r.documentPath === 'string' && r.documentPath.length > 0 && !!r.createdAt
}

/** Splits a user's own requests into what the UI needs. Pure, for tests. */
export function summarizeRequests(requests) {
  const sorted = [...requests].sort((a, b) => ts(b.createdAt || b.submittedAt) - ts(a.createdAt || a.submittedAt))
  return {
    pending: sorted.find(isReviewable) || null,
    legacyPending: sorted.find((r) => r.status === 'pending' && !isReviewable(r)) || null,
    lastRejected: sorted.find((r) => r.status === 'rejected') || null
  }
}

/** { verified, pending, legacyPending, lastRejected } for the signed-in user. */
export async function getMyVerificationState(uid) {
  const [profileSnap, reqSnap] = await Promise.all([
    getDoc(doc(db, 'users', uid)),
    getDocs(query(collection(db, 'verificationRequests'), where('uid', '==', uid)))
  ])
  const verified = profileSnap.exists() && profileSnap.data().verifiedCampus === true
  return { verified, ...summarizeRequests(reqSnap.docs.map((d) => ({ id: d.id, ...d.data() }))) }
}

export class VerificationError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

const inFlight = new Map()

function friendly(err) {
  if (err instanceof IdPhotoError || err instanceof VerificationError) return err
  const code = err?.code || ''
  if (code === 'storage/canceled') return new VerificationError('canceled', 'Upload cancelled. Nothing was submitted.')
  if (code === 'storage/unauthorized' || code === 'permission-denied') return new VerificationError('denied', 'This upload wasn’t allowed. Sign in again and retry with a JPG or PNG photo under 5 MB.')
  if (code === 'storage/retry-limit-exceeded' || code === 'unavailable' || code === 'storage/unknown' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return new VerificationError('network', 'The connection dropped before your ID was submitted. Nothing was submitted — please try again.')
  }
  return new VerificationError('error', 'We couldn’t submit your ID right now. Nothing was submitted — please try again.')
}

/**
 * Submits the ID photo. Resolves only after BOTH the photo upload and the
 * review request have succeeded: { requestId, alreadyPending }.
 *  - Already verified → VerificationError('already-verified').
 *  - A reviewable request already pending → returns it (no duplicate).
 *  - Double submits in this tab share one attempt.
 *  - If the request can't be recorded after upload, the orphan photo is
 *    deleted, so a retry starts clean.
 * onProgress(0..1) reports upload progress; onTask(task) exposes the upload
 * task so the caller can offer Cancel.
 */
export function submitIdVerification({ uid, collegeId = null, file, onProgress, onTask } = {}) {
  if (!uid || auth.currentUser?.uid !== uid) return Promise.reject(new VerificationError('signed-out', 'You need to be signed in to submit your ID.'))
  if (inFlight.has(uid)) return inFlight.get(uid)

  const run = (async () => {
    const state = await getMyVerificationState(uid)
    if (state.verified) throw new VerificationError('already-verified', 'Your account is already verified.')
    if (state.pending) return { requestId: state.pending.id, alreadyPending: true }

    const { blob, contentType } = await prepareIdPhoto(file)
    const requestRef = doc(collection(db, 'verificationRequests'))
    const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg'
    const documentPath = `verificationDocuments/${uid}/${requestRef.id}/id-card.${ext}`
    const fileRef = ref(storage, documentPath)

    await new Promise((resolve, reject) => {
      const task = uploadBytesResumable(fileRef, blob, { contentType })
      onTask?.(task)
      task.on('state_changed', (s) => onProgress?.(s.totalBytes ? s.bytesTransferred / s.totalBytes : 0), reject, resolve)
    })
    onProgress?.(1)

    try {
      await setDoc(requestRef, {
        uid,
        collegeId: typeof collegeId === 'string' && collegeId ? collegeId : null,
        status: 'pending',
        verificationMethod: 'college_id',
        documentPath,
        createdAt: serverTimestamp(),
        reviewedAt: null,
        reviewedBy: null
      })
    } catch (err) {
      await deleteObject(fileRef).catch(() => {})
      throw err
    }

    // Routing/UI hint on the profile (never trusted for access — only
    // verifiedCampus is). A failure here doesn't undo the submission.
    await setDoc(doc(db, 'users', uid), { verificationMethod: 'college_id', verificationStatus: 'pending' }, { merge: true }).catch(() => {})
    return { requestId: requestRef.id, alreadyPending: false }
  })()
    .catch((err) => {
      throw friendly(err)
    })
    .finally(() => inFlight.delete(uid))

  inFlight.set(uid, run)
  return run
}
