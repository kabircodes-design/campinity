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
import { useEffect, useState } from 'react'
import { doc, onSnapshot } from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import { db } from '../firebase/firebase.js'
import { connectivityMessage } from '../net/connectivity.js'

export const PHOTO_TARGETS = Object.freeze({ PHOTO: 'photo', CAMPUS_AVATAR: 'campusAvatar', COMMUNITY_ICON: 'communityIcon', GROUP_AVATAR: 'groupAvatar' })
/** Which entity collection a Community/Club/Group picture target belongs to. */
export const ENTITY_PHOTO_KIND = Object.freeze({ communityIcon: 'community', groupAvatar: 'group' })
const ENTITY_COLLECTION = Object.freeze({ communityIcon: 'communities', groupAvatar: 'chats' })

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

/**
 * Community / Club / Group picture: submit the cropped upload (already in the
 * uploader's quarantine) for manual Admin review. The server checks that the
 * caller manages that community or group. Nothing changes on the entity until
 * an Admin approves it.
 */
export async function submitEntityPhotoForReview({ quarantinePath, target, entityId }) {
  if (!ENTITY_PHOTO_KIND[target]) throw new Error('Unknown picture type.')
  const result = await httpsCallable(getFunctions(), 'submitProfilePhoto')({ quarantinePath, target, entityId })
  return result.data
}

/** Withdraws the entity's pending picture (any of its managers may). */
export async function cancelEntityPhotoReview(target, entityId) {
  const result = await httpsCallable(getFunctions(), 'cancelProfilePhotoSubmission')({ target, entityId })
  return result.data
}

/**
 * Live review status of a Community/Club/Group picture
 * ({communities|chats}/{id}/photoReview/status); null when there is none or
 * the viewer may not read it. Returns an unsubscribe.
 */
export function subscribeToEntityPhotoStatus(target, entityId, callback) {
  const kind = ENTITY_PHOTO_KIND[target]
  if (!kind || !entityId) {
    callback(null)
    return () => {}
  }
  try {
    return onSnapshot(
      doc(db, ENTITY_COLLECTION[target], entityId, 'photoReview', 'status'),
      (snap) => callback(snap.exists() ? snap.data() : null),
      () => callback(null)
    )
  } catch {
    callback(null)
    return () => {}
  }
}

/** React hook form of subscribeToEntityPhotoStatus (null while unknown). */
export function useEntityPhotoStatus(target, entityId, enabled = true) {
  const [status, setStatus] = useState(null)
  useEffect(() => (enabled ? subscribeToEntityPhotoStatus(target, entityId, setStatus) : undefined), [target, entityId, enabled])
  return status
}

/** A friendly message for a failed submit/cancel call. */
export function photoReviewErrorMessage(err) {
  const network = connectivityMessage(err)
  if (network) return network
  const code = err?.code || ''
  if (code.endsWith('permission-denied')) return err?.message || "You can't change this picture."
  if (code.endsWith('not-found')) return err?.message || 'That upload could not be found — please try again.'
  if (err?.code === 'storage/canceled') return 'Upload cancelled.'
  if (code.endsWith('resource-exhausted')) return "You've submitted too many photos recently. Please try again later."
  if (code.endsWith('invalid-argument')) return err?.message || "That photo can't be used. Please try a different one."
  if (code.endsWith('failed-precondition')) return err?.message || 'Please try again in a moment.'
  return "Couldn't send your photo for review. Please try again."
}
