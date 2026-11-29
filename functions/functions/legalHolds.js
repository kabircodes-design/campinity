/**
 * Legal holds for photo-review records and verification documents
 * (Phase 2B; docs/LEGAL_HOLD_WORKFLOW.md).
 *
 * A hold keeps a record (and its files) out of the DRAFT retention sweeps in
 * retentionDraft.js — for an appeal, a dispute, an investigation or a legal
 * request. The sweeps are not scheduled yet; holds work today regardless.
 *
 *  - Admin only: callers wrap these in the device-bound Admin session
 *    (onAdminCall + requireValidAdminSession). Clients can never write
 *    legalHold: both collections are server-written (firestore.rules).
 *  - Every place/release needs a reason (10–500 chars) and is recorded TWICE,
 *    atomically with the change: an entry in the record's legalHoldHistory and
 *    an entry in the Admin audit log (moderationActions). A hold can't change
 *    without its audit record.
 *  - Idempotency / races: placing an existing hold or releasing a missing one
 *    is refused (failed-precondition), inside the transaction.
 *  - Nothing is ever deleted here.
 */
const KINDS = Object.freeze({
  photoReview: { collection: 'profilePhotoSubmissions', label: 'Photo-review record' },
  verification: { collection: 'verificationRequests', label: 'Verification documents' }
})
const RECORD_ID = /^[A-Za-z0-9_-]{1,128}$/
const REASON_MIN = 10
const REASON_MAX = 500
const HISTORY_MAX = 50

function makeLegalHolds({ db, FieldValue, HttpsError, now = () => Date.now() }) {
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
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) throw fail('not-found', `${cfg.label} not found.`)
      const d = snap.data()
      const onHold = d.legalHold === true
      if (hold && onHold) throw fail('failed-precondition', 'This record is already on legal hold.')
      if (!hold && !onHold) throw fail('failed-precondition', 'This record is not on legal hold.')
      const entry = { action: hold ? 'placed' : 'released', atMs: at, byAdminUid: adminUid, reason: why }
      const history = (Array.isArray(d.legalHoldHistory) ? d.legalHoldHistory : []).concat([entry]).slice(-HISTORY_MAX)
      tx.update(ref, hold
        ? { legalHold: true, legalHoldReason: why, legalHoldSetAtMs: at, legalHoldSetBy: adminUid, legalHoldHistory: history }
        : { legalHold: false, legalHoldReleasedAtMs: at, legalHoldReleasedBy: adminUid, legalHoldHistory: history })
      tx.set(db.collection('moderationActions').doc(), {
        adminUid,
        action: hold ? 'legal_hold_placed' : 'legal_hold_released',
        targetType: kind,
        targetId: recordId,
        targetUid: d.uid || null,
        reportId: null,
        reason: why,
        viaAdminSession: true,
        createdAt: FieldValue.serverTimestamp()
      })
      return { kind, recordId, legalHold: hold }
    })
  }

  async function listHolds({ kind, pageSize = 50 } = {}) {
    const kinds = kind ? [kind] : Object.keys(KINDS)
    kinds.forEach(cfgOf)
    const limitCount = Math.min(Math.max(Number(pageSize) || 50, 1), 200)
    const out = []
    for (const k of kinds) {
      const snap = await db.collection(KINDS[k].collection).where('legalHold', '==', true).limit(limitCount).get()
      for (const d of snap.docs) {
        const x = d.data()
        out.push({ kind: k, id: d.id, uid: x.uid || null, status: x.status || null, reason: x.legalHoldReason || null, setAtMs: x.legalHoldSetAtMs || null, setBy: x.legalHoldSetBy || null })
      }
    }
    return { items: out.sort((a, b) => (b.setAtMs || 0) - (a.setAtMs || 0)) }
  }

  return { setHold, listHolds }
}

module.exports = { makeLegalHolds, LEGAL_HOLD_KINDS: KINDS, REASON_MIN, REASON_MAX }
