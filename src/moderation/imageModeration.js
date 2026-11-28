/**
 * Profile-photo review — client side (Phase 4A). There is NO automated or
 * external moderation provider: every new profile photo or selfie-based
 * campus avatar is reviewed by an Admin before it appears. The student
 * uploads to their private quarantine folder (quarantineUpload.js) and then:
 *
 *  - submitPhotoForReview()  -> submitProfilePhoto callable: the server keeps
 *    a private copy for the Admin; nothing is published yet;
 *  - cancelPhotoReview()     -> cancelProfilePhotoSubmission callable;
 *  - subscribeToPhotoReviewStatus() -> the student's own current status
 *    (profilePhotoStatus/{uid}_{target}: pending / approved / rejected +
 *    reason). firestore.rules lets each student read only their own.
 *
 * On approval the SERVER copies the photo to the public avatar folder and
 * writes it to the profile; the client never writes the avatar itself.
 */
import { doc, onSnapshot } from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import { db } from '../firebase/firebase.js'

export const PHOTO_TARGETS = Object.freeze({ PHOTO: 'photo', CAMPUS_AVATAR: 'campusAvatar' })

/** @returns {Promise<{ submissionId: string, status: 'pending' }>} */
export async function submitPhotoForReview({ quarantinePath, target = PHOTO_TARGETS.PHOTO }) {
  const result = await httpsCallable(getFunctions(), 'submitProfilePhoto')({ quarantinePath, target })
  return result.data
}

/** @returns {Promise<{ status: string }>} */
export async function cancelPhotoReview(target = PHOTO_TARGETS.PHOTO) {
  const result = await httpsCallable(getFunctions(), 'cancelProfilePhotoSubmission')({ target })
  return result.data
}

/** Live status of the signed-in student's own submission; returns an unsubscribe. */
export function subscribeToPhotoReviewStatus(uid, target, callback) {
  if (!uid) {
    callback(null)
    return () => {}
  }
  try {
    return onSnapshot(
      doc(db, 'profilePhotoStatus', `${uid}_${target}`),
      (snap) => callback(snap.exists() ? snap.data() : null),
      () => callback(null)
    )
  } catch {
    // Status is informational only — never break the page over it.
    callback(null)
    return () => {}
  }
}

/** A friendly message for a failed submit/cancel call. */
export function photoReviewErrorMessage(err) {
  const code = err?.code || ''
  if (code.endsWith('resource-exhausted')) return "You've submitted too many photos recently. Please try again later."
  if (code.endsWith('invalid-argument')) return err?.message || "That photo can't be used. Please try a different one."
  if (code.endsWith('failed-precondition')) return err?.message || 'Please try again in a moment.'
  return "Couldn't send your photo for review. Please try again."
}
