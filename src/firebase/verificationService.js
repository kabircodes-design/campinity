import { collection, doc, getDocs, query, runTransaction, serverTimestamp, where } from 'firebase/firestore'
import { getDownloadURL, ref } from 'firebase/storage'
import { db, storage } from './firebase.js'

// Submitting an ID: src/verification/idVerificationService.js
// (submitIdVerification) — the one pipeline used by onboarding and the
// in-app Verify page. The helpers below are the legacy client-side review
// tools used by /verification-requests.

/**
 * Admin-only in practice — see getPendingCollegeRequests' identical
 * reasoning in collegeRequestService.js: there is no client-readable
 * "am I an admin" signal, the query itself is rejected by Firestore
 * for a non-admin.
 */
export async function getPendingVerificationRequests() {
  const snap = await getDocs(query(collection(db, 'verificationRequests'), where('status', '==', 'pending')))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
}

/**
 * Resolves a download URL for a specific document ON DEMAND, only
 * when an admin is actually reviewing it — never stored anywhere,
 * never attached to the request record itself. Storage's own rule
 * (owner-or-admin read) is the real gate; this function doesn't
 * duplicate that check client-side, the getDownloadURL call itself
 * will fail for an unauthorized caller.
 */
export async function getVerificationDocumentUrl(documentPath) {
  return getDownloadURL(ref(storage, documentPath))
}

/**
 * Approval writes to TWO documents — the request and the user's own
 * profile — inside one transaction, so a request can never end up
 * approved with the user still unverified, or vice versa. Both writes
 * are independently authorized by firestore.rules' own admin checks
 * (exists(platformAdmins/{uid})) — this function doesn't grant
 * anything itself, it just performs the writes the rules already
 * permit for a genuine admin and reject for anyone else.
 *
 * Rejection only touches the request — verifiedCampus is never
 * written at all for a rejection, matching "user remains unverified."
 */
export async function reviewVerificationRequest(requestId, decision, reviewerUid) {
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new Error('Decision must be "approved" or "rejected".')
  }

  const requestRef = doc(db, 'verificationRequests', requestId)

  await runTransaction(db, async (transaction) => {
    const requestSnap = await transaction.get(requestRef)
    if (!requestSnap.exists()) throw new Error('This request no longer exists.')
    const requestData = requestSnap.data()

    if (requestData.status !== 'pending') {
      throw new Error(`This request was already ${requestData.status}.`)
    }

    if (decision === 'approved') {
      transaction.update(doc(db, 'users', requestData.uid), { verifiedCampus: true })
    }

    transaction.update(requestRef, {
      status: decision,
      reviewedBy: reviewerUid,
      reviewedAt: serverTimestamp()
    })
  })
}
