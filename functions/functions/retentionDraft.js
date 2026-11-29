/**
 * DRAFT retention periods — PENDING LEGAL APPROVAL. NOT SCHEDULED, NOT
 * EXPORTED, NOT CALLED FROM ANYWHERE. (docs/RETENTION_DRAFT_PHOTO_AND_VERIFICATION.md)
 *
 * Proposed operational decisions (owner, 2026-11-29), subject to legal review:
 *  - Photo-review records: 90 days after the FINAL review decision.
 *  - Verification documents: 180 days after the verification decision.
 *
 * Both sweeps default to DRY RUN: they only report what WOULD be affected.
 * A real run needs { dryRun: false, confirm: <exact phrase> } — and wiring
 * into scheduledRetentionCleanup is a separate, approved change. Today's
 * behaviour (keep everything) is unchanged.
 *
 * Never touched:
 *  - pending / reviewing items (no final decision yet);
 *  - anything with legalHold === true (set by an Admin for an appeal,
 *    dispute, investigation or legal request);
 *  - published pictures (users' avatars, community icons, group photos) —
 *    those live as long as the profile/community/group uses them;
 *  - the Admin audit log (moderationActions), which has its own period;
 *  - the verification DECISION itself (status, date, college) — only the
 *    uploaded document files are removed, so "verified" stays provable.
 */
const DAY = 24 * 60 * 60 * 1000
const PHOTO_REVIEW_RETENTION_MS = 90 * DAY
const VERIFICATION_DOC_RETENTION_MS = 180 * DAY
const CONFIRM_PHOTO = 'DELETE-PHOTO-REVIEW-RECORDS'
const CONFIRM_VERIFICATION = 'DELETE-VERIFICATION-DOCUMENTS'
const ENTITY_COLLECTION = { communityIcon: 'communities', groupAvatar: 'chats' }

const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t instanceof Date ? t.getTime() : typeof t === 'number' ? t : null)

/** Storage path of a Firebase Storage download URL or a plain path (else null). */
function storagePathOf(value) {
  if (typeof value !== 'string' || !value) return null
  const m = value.match(/\/o\/([^?#]+)/)
  if (m) return decodeURIComponent(m[1])
  return /^https?:/.test(value) ? null : value
}

function makePhotoReviewRetention({ db, bucket, now = () => Date.now(), retentionMs = PHOTO_REVIEW_RETENTION_MS }) {
  async function run({ dryRun = true, confirm = '', maxDocs = 500 } = {}) {
    if (!dryRun && confirm !== CONFIRM_PHOTO) throw new Error(`Refusing to delete: pass confirm '${CONFIRM_PHOTO}'.`)
    const cutoff = new Date(now() - retentionMs)
    // Final decisions: approved/rejected carry reviewedAt; cancelled carry closedAt.
    const [reviewed, closed] = await Promise.all([
      db.collection('profilePhotoSubmissions').where('reviewedAt', '<', cutoff).limit(maxDocs).get(),
      db.collection('profilePhotoSubmissions').where('closedAt', '<', cutoff).limit(maxDocs).get()
    ])
    const seen = new Set()
    const report = { dryRun, cutoff: cutoff.toISOString(), eligible: [], skippedHold: 0, skippedNotFinal: 0, deleted: 0 }
    for (const d of [...reviewed.docs, ...closed.docs]) {
      if (seen.has(d.id)) continue
      seen.add(d.id)
      const s = d.data()
      if (!['approved', 'rejected', 'cancelled'].includes(s.status)) { report.skippedNotFinal++; continue }
      if (s.legalHold === true) { report.skippedHold++; continue }
      const decidedAtMs = ms(s.reviewedAt) || ms(s.closedAt)
      report.eligible.push({ id: d.id, status: s.status, target: s.target, entityId: s.entityId || null, decidedAt: decidedAtMs ? new Date(decidedAtMs).toISOString() : null })
      if (dryRun) continue
      // Status doc: only if it still points at this (final) submission.
      const statusRef = ENTITY_COLLECTION[s.target]
        ? db.collection(ENTITY_COLLECTION[s.target]).doc(s.entityId).collection('photoReview').doc('status')
        : db.collection('profilePhotoStatus').doc(`${s.uid}_${s.target}`)
      await db.runTransaction(async (tx) => {
        const [sub, st] = [await tx.get(d.ref), await tx.get(statusRef)]
        if (!sub.exists || sub.data().legalHold === true || !['approved', 'rejected', 'cancelled'].includes(sub.data().status)) return
        if (st.exists && st.data().submissionId === d.id && st.data().status !== 'pending') tx.delete(statusRef)
        tx.delete(d.ref)
      })
      // A private review copy should already be gone; remove any leftover. Never the published picture.
      if (typeof s.reviewPath === 'string' && s.reviewPath.startsWith('photoReviews/')) await bucket.file(s.reviewPath).delete().catch(() => {})
      report.deleted++
    }
    return report
  }
  return { run }
}

function makeVerificationDocRetention({ db, bucket, FieldValue, now = () => Date.now(), retentionMs = VERIFICATION_DOC_RETENTION_MS }) {
  async function run({ dryRun = true, confirm = '', maxDocs = 500 } = {}) {
    if (!dryRun && confirm !== CONFIRM_VERIFICATION) throw new Error(`Refusing to delete: pass confirm '${CONFIRM_VERIFICATION}'.`)
    const cutoff = new Date(now() - retentionMs)
    const snap = await db.collection('verificationRequests').where('reviewedAt', '<', cutoff).limit(maxDocs).get()
    const report = { dryRun, cutoff: cutoff.toISOString(), eligible: [], skippedHold: 0, skippedNotFinal: 0, alreadyDone: 0, deletedFiles: 0 }
    for (const d of snap.docs) {
      const r = d.data()
      if (!['approved', 'rejected'].includes(r.status)) { report.skippedNotFinal++; continue }
      if (r.legalHold === true) { report.skippedHold++; continue }
      if (r.documentsDeletedAt) { report.alreadyDone++; continue }
      // Only this user's own verification files.
      const files = [r.documentPath, storagePathOf(r.idCardUrl)]
        .filter((p) => typeof p === 'string' && (p.startsWith(`verificationDocuments/${r.uid}/`) || p === `studentIds/${r.uid}`))
      report.eligible.push({ id: d.id, uid: r.uid, status: r.status, decidedAt: ms(r.reviewedAt) ? new Date(ms(r.reviewedAt)).toISOString() : null, files: files.length })
      if (dryRun) continue
      // CLAIM in a transaction right before deleting (Phase 2E): a legal hold
      // placed after the listing, or a parallel run that already finished,
      // always wins. The claim (purgeStartedAtMs) makes legalHolds.setHold
      // refuse a new hold until the files are gone, so the two can't
      // interleave; it's cleared once the documents are removed.
      const claim = await db.runTransaction(async (tx) => {
        const fresh = await tx.get(d.ref)
        if (!fresh.exists) return 'gone'
        const x = fresh.data()
        if (x.legalHold === true) return 'held'
        if (x.documentsDeletedAt) return 'done'
        if (!x.purgeStartedAtMs) tx.update(d.ref, { purgeStartedAtMs: now() })
        return 'claimed'
      })
      if (claim === 'held') { report.skippedHold++; continue }
      if (claim !== 'claimed') continue
      for (const p of files) {
        await bucket.file(p).delete().catch((e) => { if (!(e && (e.code === 404 || /No such object/i.test(String(e.message))))) throw e })
        report.deletedFiles++
      }
      // Keep the decision (status, reviewedAt, college); drop the document references.
      await d.ref.update({ documentPath: FieldValue.delete(), idCardUrl: FieldValue.delete(), documentsDeletedAt: FieldValue.serverTimestamp(), purgeStartedAtMs: FieldValue.delete() })
    }
    return report
  }
  return { run }
}

module.exports = {
  makePhotoReviewRetention,
  makeVerificationDocRetention,
  PHOTO_REVIEW_RETENTION_MS,
  VERIFICATION_DOC_RETENTION_MS,
  CONFIRM_PHOTO,
  CONFIRM_VERIFICATION,
  storagePathOf
}
