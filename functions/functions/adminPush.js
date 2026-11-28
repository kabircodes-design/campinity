/**
 * Admin push notifications (pre-deployment feature 1).
 *
 * The private Admin app gets a push when something genuinely needs an Admin:
 * a profile photo to review, a report (user, content, Marketplace listing),
 * a brand application, a campus-verification / college / achievement request.
 *
 * Separation from user notifications
 *  - User tokens live in users/{uid}/devices/{deviceId} (owner-writable,
 *    notifications/engine.js). Admin tokens live in adminPushDevices/{adminDeviceId},
 *    keyed by the ENROLLED admin device (adminDevices/{id}), written ONLY by
 *    this module through a session-verified callable. Firestore rules deny all
 *    client access to adminPushDevices / adminPushEvents / adminPushState.
 *  - A user client can never register an admin token or trigger an admin push:
 *    pushes are composed here from server-side triggers; clients only create the
 *    underlying records (e.g. a report), and the text is fixed by `kind`.
 *
 * Who receives
 *  - Every enabled adminPushDevices record whose adminDevices/{deviceId} is
 *    still `active` and whose owner (ownerUid) is the uid that registered it.
 *    This is re-checked at send time, so a revoked device or a reassigned token
 *    never receives anything, regardless of what the record says.
 *  - The 4-hour admin SESSION is not required to receive (a push exists to tell
 *    the owner something is waiting while the panel is locked). Opening the item
 *    still requires unlocking with the password + device key; the payload carries
 *    no data that would be useful without that.
 *  - Signing the Admin app out of Firebase unregisters the device (adminUnregisterPushDevice);
 *    revoking a device disables its record (adminDevice.js revokeDevice).
 *
 * Payload privacy
 *  - Title/body are fixed generic strings per kind ("New report to review") —
 *    never names, report text, reasons, photos, emails or brand names.
 *  - data: { type:'admin_attention', kind, section, itemId, eventId } — itemId is
 *    an opaque document id; the admin app fetches details through the
 *    authorized callables after unlocking.
 *
 * Reliability
 *  - Idempotent per event: adminPushEvents/{eventId} is created with create(),
 *    so trigger retries / duplicate invocations never send twice.
 *  - Throttled per kind (THROTTLE_MS): bursts collapse into one push that says
 *    how many arrived ("3 new reports to review"); Android `tag` per kind
 *    replaces the previous notification of the same kind instead of stacking.
 *  - Stale/invalid tokens (FCM not-registered / invalid) disable the record.
 */
const THROTTLE_MS = 60 * 1000
const TOKEN_RE = /^[A-Za-z0-9:_\-]{20,4096}$/
const DEVICE_RE = /^[a-f0-9]{32}$/

/** kind -> fixed, non-identifying copy and the Admin section to open. */
const KINDS = {
  profile_photo: { section: 'profile-photos', title: 'Profile photo to review', one: 'A new profile photo is waiting for review.', many: (n) => `${n} new profile photos are waiting for review.` },
  user_report: { section: 'reports', title: 'New report', one: 'A user was reported.', many: (n) => `${n} new user reports.` },
  content_report: { section: 'reports', title: 'New report', one: 'Content was reported.', many: (n) => `${n} new content reports.` },
  marketplace_report: { section: 'reports', title: 'Marketplace report', one: 'A Marketplace listing was reported.', many: (n) => `${n} new Marketplace reports.` },
  app_problem: { section: 'reports', title: 'Problem reported', one: 'A user reported a problem with the app.', many: (n) => `${n} new problem reports.` },
  brand_application: { section: 'marketplace', title: 'Brand application', one: 'A new brand application is waiting for review.', many: (n) => `${n} new brand applications.` },
  campus_verification: { section: 'photo-verification', title: 'Verification request', one: 'A campus verification request is waiting.', many: (n) => `${n} campus verification requests are waiting.` },
  college_request: { section: 'college-requests', title: 'College request', one: 'A new college was requested.', many: (n) => `${n} new college requests.` },
  achievement: { section: 'achievement-verification', title: 'Achievement to verify', one: 'An achievement certificate is waiting.', many: (n) => `${n} achievement certificates are waiting.` }
}

/** Report targetType -> push kind. */
function reportKind(targetType) {
  if (targetType === 'product') return 'marketplace_report'
  if (targetType === 'user') return 'user_report'
  if (targetType === 'app_problem') return 'app_problem'
  return 'content_report'
}

function makeAdminPush({ db, messaging, FieldValue, Timestamp, now = () => Date.now(), log = () => {} }) {
  const d = () => (typeof db === 'function' ? db() : db)
  const devices = () => d().collection('adminPushDevices')
  const events = () => d().collection('adminPushEvents')
  const state = (kind) => d().collection('adminPushState').doc(kind)

  // ---------------------------------------------------------------- registration
  /** session = requireValidAdminSession(...) result: { createdByUid, deviceId }. */
  async function registerDevice(session, { fcmToken, platform } = {}) {
    if (!session || !DEVICE_RE.test(String(session.deviceId || ''))) throw Object.assign(new Error('Admin device required.'), { code: 'failed-precondition' })
    if (typeof fcmToken !== 'string' || !TOKEN_RE.test(fcmToken)) throw Object.assign(new Error('Invalid push token.'), { code: 'invalid-argument' })
    const ref = devices().doc(session.deviceId)
    await d().runTransaction(async (tx) => {
      const dev = await tx.get(d().collection('adminDevices').doc(session.deviceId))
      if (!dev.exists || dev.data().status !== 'active' || dev.data().ownerUid !== session.createdByUid) {
        throw Object.assign(new Error('This device is no longer authorized.'), { code: 'permission-denied' })
      }
      const same = await tx.get(devices().where('fcmToken', '==', fcmToken).limit(10))
      for (const doc of same.docs) {
        if (doc.id !== session.deviceId && doc.data().enabled) tx.set(doc.ref, { enabled: false, disabledReason: 'token-reassigned', updatedAt: FieldValue.serverTimestamp() }, { merge: true })
      }
      tx.set(ref, {
        deviceId: session.deviceId,
        adminUid: session.createdByUid,
        fcmToken,
        platform: platform === 'android' ? 'android' : 'web',
        enabled: true,
        disabledReason: null,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true })
    })
    return { ok: true }
  }

  async function unregisterDevice(session, reason = 'signed-out') {
    if (!session || !DEVICE_RE.test(String(session.deviceId || ''))) return { ok: true }
    await devices().doc(session.deviceId).set({ enabled: false, disabledReason: reason, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
    return { ok: true }
  }

  async function disableForDevice(deviceId, reason) {
    if (!DEVICE_RE.test(String(deviceId || ''))) return
    await devices().doc(deviceId).set({ enabled: false, disabledReason: reason, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
  }

  // ---------------------------------------------------------------- delivery
  async function recipients() {
    const snap = await devices().where('enabled', '==', true).limit(50).get()
    const out = []
    for (const doc of snap.docs) {
      const r = doc.data()
      const dev = await d().collection('adminDevices').doc(doc.id).get()
      // Re-checked at send time: revoked / unknown device, or a record whose
      // owner doesn't match the enrolled owner, never receives anything.
      if (!dev.exists || dev.data().status !== 'active' || dev.data().ownerUid !== r.adminUid || !TOKEN_RE.test(String(r.fcmToken || ''))) {
        await doc.ref.set({ enabled: false, disabledReason: 'device-not-active', updatedAt: FieldValue.serverTimestamp() }, { merge: true })
        continue
      }
      out.push({ ref: doc.ref, token: r.fcmToken })
    }
    return out
  }

  /**
   * One admin-attention event. eventId must be stable per underlying record
   * (e.g. `report_<id>`) so a retried trigger is a no-op.
   */
  async function notify({ kind, itemId, eventId }) {
    const spec = KINDS[kind]
    if (!spec || !eventId) return { skipped: 'unknown-kind' }
    const t = now()
    const evRef = events().doc(String(eventId).slice(0, 200))
    try {
      await evRef.create({ kind, itemId: String(itemId || '').slice(0, 200), createdAt: Timestamp.fromMillis(t), status: 'queued' })
    } catch (err) {
      if (err && (err.code === 6 || /already exists/i.test(err.message || ''))) return { skipped: 'duplicate' }
      throw err
    }

    // Per-kind throttle: inside the window, count it and let the next push say "N new".
    let send = false
    let count = 1
    await d().runTransaction(async (tx) => {
      const s = await tx.get(state(kind))
      const cur = s.exists ? s.data() : {}
      const last = cur.lastSentAt && cur.lastSentAt.toMillis ? cur.lastSentAt.toMillis() : 0
      if (t - last < THROTTLE_MS) {
        tx.set(state(kind), { pending: (cur.pending || 0) + 1 }, { merge: true })
      } else {
        count = (cur.pending || 0) + 1
        send = true
        tx.set(state(kind), { lastSentAt: Timestamp.fromMillis(t), pending: 0 }, { merge: true })
      }
    })
    if (!send) {
      await evRef.set({ status: 'coalesced' }, { merge: true })
      return { coalesced: true }
    }

    const to = await recipients()
    const body = count > 1 ? spec.many(count) : spec.one
    const message = {
      notification: { title: spec.title, body },
      data: { type: 'admin_attention', kind, section: spec.section, itemId: String(itemId || ''), eventId: String(eventId) },
      android: {
        priority: 'high',
        collapseKey: `admin_${kind}`,
        notification: { channelId: 'admin_attention', tag: `admin_${kind}`, icon: 'ic_stat_admin', color: '#1d5dfa' }
      }
    }
    let sent = 0
    let failed = 0
    if (to.length && messaging) {
      let res
      try {
        res = await messaging.sendEachForMulticast({ ...message, tokens: to.map((x) => x.token) })
      } catch (err) {
        // The event is already recorded (a retry would be a no-op), so record the failure instead of throwing.
        await evRef.set({ status: 'send-error', error: String((err && err.code) || (err && err.message) || 'error').slice(0, 120) }, { merge: true })
        log('admin push send error', { kind, code: err && err.code })
        return { recipients: to.length, sent: 0, failed: to.length, error: true }
      }
      for (let i = 0; i < res.responses.length; i++) {
        const r = res.responses[i]
        if (r.success) sent++
        else {
          failed++
          const code = r.error && r.error.code
          if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token' || code === 'messaging/invalid-argument') {
            await to[i].ref.set({ enabled: false, disabledReason: 'token-invalid', updatedAt: FieldValue.serverTimestamp() }, { merge: true })
          }
        }
      }
    }
    await evRef.set({ status: messaging ? 'sent' : 'dry-run', recipients: to.length, sent, failed, title: spec.title, body, count }, { merge: true })
    log('admin push', { kind, recipients: to.length, sent, failed, dryRun: !messaging })
    return { recipients: to.length, sent, failed, count, message }
  }

  // ---------------------------------------------------------------- trigger adapters
  const onPhotoSubmissionCreated = ({ after, params }) =>
    after && after.status === 'pending' ? notify({ kind: 'profile_photo', itemId: params.submissionId, eventId: `photo_${params.submissionId}` }) : null
  const onReportCreated = ({ after, params }) =>
    after ? notify({ kind: reportKind(after.targetType), itemId: params.reportId, eventId: `report_${params.reportId}` }) : null
  const onBrandApplicationWritten = ({ before, after, params }) => {
    if (!after || after.status !== 'submitted' || (before && before.status === 'submitted')) return null
    const at = after.submittedAt && after.submittedAt.toMillis ? after.submittedAt.toMillis() : 0
    return notify({ kind: 'brand_application', itemId: params.uid, eventId: `brand_${params.uid}_${at}` })
  }
  const onVerificationRequestCreated = ({ after, params }) =>
    after && (after.status || 'pending') === 'pending' ? notify({ kind: 'campus_verification', itemId: params.requestId, eventId: `verify_${params.requestId}` }) : null
  const onCollegeRequestCreated = ({ after, params }) =>
    after && (after.status || 'pending') === 'pending' ? notify({ kind: 'college_request', itemId: params.requestId, eventId: `college_${params.requestId}` }) : null
  const onAchievementCreated = ({ after, params }) =>
    after && (after.status || 'pending') === 'pending' ? notify({ kind: 'achievement', itemId: `${params.uid}/${params.submissionId}`, eventId: `achv_${params.uid}_${params.submissionId}` }) : null

  return {
    registerDevice, unregisterDevice, disableForDevice, notify, recipients,
    onPhotoSubmissionCreated, onReportCreated, onBrandApplicationWritten, onVerificationRequestCreated, onCollegeRequestCreated, onAchievementCreated
  }
}

module.exports = { makeAdminPush, ADMIN_PUSH_KINDS: KINDS, reportKind, ADMIN_PUSH_THROTTLE_MS: THROTTLE_MS }
