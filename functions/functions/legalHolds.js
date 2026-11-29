/**
 * Legal holds (Phase 2B; unified in Phase 2D; docs/LEGAL_HOLD_WORKFLOW.md).
 *
 * One implementation for every record kind that can be held:
 *   photoReview   profilePhotoSubmissions/{id}   90-day draft sweep
 *   verification  verificationRequests/{id}      180-day draft sweep + account deletion
 *   evidence      moderationEvidence/{caseId}    180-day evidence purge (scheduled job)
 *
 *  - Admin only: callers wrap these in the device-bound Admin session
 *    (onAdminCall + requireValidAdminSession). Clients can never write
 *    legalHold: all three collections are server-written (firestore.rules).
 *  - Every place/release needs a reason (10–500 chars) and is recorded TWICE,
 *    atomically with the change: an entry in the record's legalHoldHistory and
 *    an entry in the Admin audit log (moderationActions). A hold can't change
 *    without its audit record.
 *  - Races: placing an existing hold or releasing a missing one is refused
 *    (failed-precondition) inside the transaction. A record whose deletion has
 *    already started (purgeStartedAtMs, set by a cleanup's own transaction)
 *    can't be held any more, so a cleanup and a hold can't interleave.
 *  - Account deletion (Phase 2D, F6): a verification record that was held when
 *    its owner deleted their account is KEPT (ownerAccountDeletedAtMs). When
 *    the hold is released, the owner's deletion request is completed: that
 *    record and its own files are deleted, audit-logged. Nothing else here
 *    ever deletes anything.
 */
const KINDS = Object.freeze({
  photoReview: {
    collection: 'profilePhotoSubmissions',
    label: 'Photo-review record',
    uidField: 'uid',
    auditTargetType: 'photoReview',
    actions: { placed: 'legal_hold_placed', released: 'legal_hold_released' }
  },
  verification: {
    collection: 'verificationRequests',
    label: 'Verification documents',
    uidField: 'uid',
    auditTargetType: 'verification',
    actions: { placed: 'legal_hold_placed', released: 'legal_hold_released' },
    ownFiles: verificationFiles
  },
  evidence: {
    collection: 'moderationEvidence',
    label: 'Moderation evidence',
    uidField: 'ownerUid',
    // Same audit names as the original evidence hold (adminSetEvidenceHold), so
    // existing audit-log entries and their labels stay consistent.
    auditTargetType: 'moderationEvidence',
    actions: { placed: 'evidence_hold_set', released: 'evidence_hold_released' }
  }
})
const RECORD_ID = /^[A-Za-z0-9_-]{1,128}$/
const REASON_MIN = 10
const REASON_MAX = 500
const HISTORY_MAX = 50

/** Storage path of a Firebase Storage download URL or a plain path (else null). */
function storagePathOf(value) {
  if (typeof value !== 'string' || !value) return null
  const m = value.match(/\/o\/([^?#]+)/)
  if (m) return decodeURIComponent(m[1])
  return /^https?:/.test(value) ? null : value
}

/** The verification files that belong to this record's owner (never anything else). */
function verificationFiles(d) {
  const uid = d && d.uid
  if (!uid) return []
  return [d.documentPath, storagePathOf(d.idCardUrl)]
    .filter((p) => typeof p === 'string' && !p.includes('..') && (p.startsWith(`verificationDocuments/${uid}/`) || p === `studentIds/${uid}`))
}

function makeLegalHolds({ db, FieldValue, HttpsError, bucket = null, now = () => Date.now(), log = () => {} }) {
  const fail = (code, msg) => new HttpsError(code, msg)
  const cfgOf = (kind) => {
    const cfg = KINDS[kind]
    if (!cfg) throw fail('invalid-argument', 'Unknown record type.')
    return cfg
  }

  async function setHold({ adminUid, kind, recordId, hold, reason }) {
    const cfg = cfgOf(kind)
    if (typeof recordId !== 'string' || !RECORD_ID.test(recordId)) throw fail('invalid-argument', 'Missing record.')
    if (typeof hold !== 'boolean') throw fail('invalid-argument', 'Say whether to place or release the hold.')
    const why = typeof reason === 'string' ? reason.trim() : ''
    if (why.length < REASON_MIN || why.length > REASON_MAX) throw fail('invalid-argument', `A reason is required (${REASON_MIN}–${REASON_MAX} characters).`)
    if (!adminUid) throw fail('permission-denied', 'Admin session required.')

    const ref = db.collection(cfg.collection).doc(recordId)
    const at = now()
    let purge = null
    const result = await db.runTransaction(async (tx) => {
      purge = null
      const snap = await tx.get(ref)
      if (!snap.exists) throw fail('not-found', `${cfg.label} not found.`)
      const d = snap.data()
      const onHold = d.legalHold === true
      if (hold && onHold) throw fail('failed-precondition', 'This record is already on legal hold.')
      if (!hold && !onHold) throw fail('failed-precondition', 'This record is not on legal hold.')
      if (hold && d.purgeStartedAtMs) throw fail('failed-precondition', 'This record is already being deleted by retention and can no longer be held.')
      const entry = { action: hold ? 'placed' : 'released', atMs: at, byAdminUid: adminUid, reason: why }
      const history = (Array.isArray(d.legalHoldHistory) ? d.legalHoldHistory : []).concat([entry]).slice(-HISTORY_MAX)
      // Released after the owner deleted their account: complete that deletion.
      const completesDeletion = !hold && Boolean(d.ownerAccountDeletedAtMs)
      if (completesDeletion) {
        purge = { uid: d[cfg.uidField] || null, files: cfg.ownFiles ? cfg.ownFiles(d) : [] }
        tx.delete(ref)
      } else {
        tx.update(ref, hold
          ? { legalHold: true, legalHoldReason: why, legalHoldSetAtMs: at, legalHoldSetBy: adminUid, legalHoldHistory: history }
          : { legalHold: false, legalHoldReleasedAtMs: at, legalHoldReleasedBy: adminUid, legalHoldHistory: history })
      }
      tx.set(db.collection('moderationActions').doc(), {
        adminUid,
        action: hold ? cfg.actions.placed : cfg.actions.released,
        targetType: cfg.auditTargetType,
        targetId: recordId,
        targetUid: d[cfg.uidField] || null,
        reportId: null,
        reason: why,
        ...(completesDeletion ? { completedAccountDeletion: true, deletedFiles: purge.files.length } : {}),
        viaAdminSession: true,
        createdAt: FieldValue.serverTimestamp()
      })
      return { kind, recordId, legalHold: hold, ...(completesDeletion ? { recordDeleted: true } : {}) }
    })
    if (purge && purge.files.length) result.filesNotDeleted = await deletePurgedFiles(cfg, purge)
    return result
  }

  // A file shared with ANOTHER record of the same owner that is still held
  // (e.g. studentIds/{uid}) stays until that record is released too.
  async function deletePurgedFiles(cfg, { uid, files }) {
    if (!bucket) return files.length
    const stillHeld = uid ? await db.collection(cfg.collection).where(cfg.uidField, '==', uid).where('legalHold', '==', true).get() : { docs: [] }
    const keep = new Set(stillHeld.docs.flatMap((s) => (cfg.ownFiles ? cfg.ownFiles(s.data()) : [])))
    let failed = 0
    for (const p of files) {
      if (keep.has(p)) continue
      try {
        await bucket.file(p).delete({ ignoreNotFound: true })
      } catch (err) {
        failed++
        log('legal hold: file not deleted after release', { path: p, message: err && err.message })
      }
    }
    return failed
  }

  async function listHolds({ kind, pageSize = 50 } = {}) {
    const kinds = kind ? [kind] : Object.keys(KINDS)
    kinds.forEach(cfgOf)
    const limitCount = Math.min(Math.max(Number(pageSize) || 50, 1), 200)
    const out = []
    for (const k of kinds) {
      const cfg = KINDS[k]
      const snap = await db.collection(cfg.collection).where('legalHold', '==', true).limit(limitCount).get()
      for (const d of snap.docs) {
        const x = d.data()
        out.push({
          kind: k,
          id: d.id,
          uid: x[cfg.uidField] || null,
          status: x.status || null,
          reason: x.legalHoldReason || null,
          setAtMs: x.legalHoldSetAtMs || null,
          setBy: x.legalHoldSetBy || null,
          ownerAccountDeleted: Boolean(x.ownerAccountDeletedAtMs)
        })
      }
    }
    return { items: out.sort((a, b) => (b.setAtMs || 0) - (a.setAtMs || 0)) }
  }

  return { setHold, listHolds }
}

module.exports = { makeLegalHolds, LEGAL_HOLD_KINDS: KINDS, REASON_MIN, REASON_MAX, verificationFiles, storagePathOf }
