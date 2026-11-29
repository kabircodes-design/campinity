/**
 * Campinity Cloud Functions.
 *
 * Profile photos (Phase 4A): NO automated/external moderation provider and
 * no API key. Every new profile photo or selfie-based campus avatar is
 * reviewed by an Admin first — see photoReview.js (student submit/cancel,
 * Admin list/preview/approve/reject through the device-bound Admin session).
 * moderateProfilePhoto remains only as a compatibility entry point for older
 * app versions: it submits the photo for review and answers REVIEW.
 */

const { onCall: baseOnCall, onRequest, HttpsError } = require('firebase-functions/v2/https')

// ---------------------------------------------------------------------
// App Check for app callables (docs/APP_CHECK_ROLLOUT.md). OFF until the
// owner approves: set APP_CHECK_ENFORCE=true in functions/.env.<project>.
// While off, a small sample of calls WITHOUT an App Check token is logged
// ("appCheck":"missing") so readiness can be measured before enforcing.
// Admin-app functions use onAdminCall instead: they already require the
// device-bound admin signature, and the admin APK has no App Check provider.
// ---------------------------------------------------------------------
const APP_CHECK_ENFORCE = process.env.APP_CHECK_ENFORCE === 'true'
function onCall(opts, handler) {
  return baseOnCall({ ...opts, enforceAppCheck: APP_CHECK_ENFORCE }, (request) => {
    if (!APP_CHECK_ENFORCE && !request.app && Math.random() < 0.02) console.log(JSON.stringify({ appCheck: 'missing', sampled: true }))
    return handler(request)
  })
}
const onAdminCall = baseOnCall
const { onDocumentCreated, onDocumentDeleted, onDocumentWritten, onDocumentUpdated } = require('firebase-functions/v2/firestore')
const { setGlobalOptions } = require('firebase-functions/v2')
const admin = require('firebase-admin')
// Modular imports: the same objects as admin.firestore.* in production, and
// (unlike the namespace) defined in the Functions emulator, so every
// function can be exercised locally.
const { FieldValue, Timestamp, FieldPath } = require('firebase-admin/firestore')
const { sendVerificationEmail } = require('./email/mailer.js')

admin.initializeApp()
setGlobalOptions({ maxInstances: 10 })

const bucket = () => admin.storage().bucket()
const db = () => admin.firestore()


// ---------------------------------------------------------------------
// Profile-photo manual review (Phase 4A, photoReview.js). Students submit;
// only an Admin (device-bound session) approves or rejects; the server alone
// publishes the photo and writes the profile.
// ---------------------------------------------------------------------
let photoReviewInstance = null
function photoReview() {
  if (!photoReviewInstance) {
    const { makePhotoReview } = require('./photoReview.js')
    const { makeRateLimiter, LIMITS } = require('./rateLimit.js')
    photoReviewInstance = makePhotoReview({
      db: db(),
      bucket,
      FieldValue,
      HttpsError,
      limiter: makeRateLimiter({ db: db(), HttpsError }),
      limits: LIMITS,
      storageHost: process.env.FIREBASE_STORAGE_EMULATOR_HOST ? `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}` : 'https://firebasestorage.googleapis.com'
    })
  }
  return photoReviewInstance
}

exports.submitProfilePhoto = onCall({ region: 'us-central1' }, (request) => photoReview().submit(request))
exports.cancelProfilePhotoSubmission = onCall({ region: 'us-central1' }, (request) => photoReview().cancel(request))
// Compatibility for app versions that still call the old moderation entry
// point: the photo is submitted for Admin review (never published directly).
exports.moderateProfilePhoto = onCall({ region: 'us-central1' }, async (request) => {
  const res = await photoReview().submit(request)
  return { decision: 'REVIEW', submissionId: res.submissionId }
})

exports.adminListPhotoSubmissions = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, status, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  return photoReview().adminList({ status, pageSize })
})

exports.adminGetPhotoSubmissionPreview = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, submissionId } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  return photoReview().adminPreview({ submissionId })
})

exports.adminReviewPhotoSubmission = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, submissionId, decision, reason } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  const result = await photoReview().adminReview({ submissionId, decision, reason })
  await logAdminAction({
    adminUid: session.createdByUid,
    action: result.status === 'approved' ? 'profile_photo_approved' : 'profile_photo_rejected',
    targetType: 'profilePhotoSubmission',
    targetId: submissionId,
    targetUid: result.uid,
    reason: result.status === 'rejected' ? String(reason || '').trim().slice(0, 300) : null
  })
  return { status: result.status }
})

/**
 * getVerifiedPostDocumentUrl was removed as part of the ground-up
 * document-system rebuild (see src/firebase/documentService.js's
 * header). It went through three rounds of live-deployed failures —
 * getSignedUrl() throwing due to this project's Cloud Functions v2
 * default-service-account IAM limitation (no signBlob permission),
 * then an unopenable data: URI once switched to a base64 response,
 * then a blank render from a stale stored contentType even after that
 * was fixed with a client-side blob: URL conversion. Rather than patch
 * this delivery mechanism a fourth time, post PDFs now use Storage's
 * own getDownloadURL() directly from the client, gated by Storage
 * rules (storage.rules' campusDocuments/ block) instead of a Cloud
 * Function — the same authorization model (owner always allowed,
 * everyone else needs verifiedCampus), just enforced at the point of
 * access instead of pre-computed here. Nothing else in this file calls
 * or depends on this function.
 */

/**
 * checkAdminStatus — new this pass, added on top of the original
 * moderateProfilePhoto above (which is otherwise unchanged, restored
 * verbatim from the original source). The only safe way for a client
 * to find out whether the current user is a platform admin, given
 * platformAdmins/{uid} is deliberately locked to `allow read: if
 * false` for every client (confirmed by reading firestore.rules
 * directly) — even the admin themselves cannot read their own grant
 * document via the client SDK. This function uses the Admin SDK
 * (which bypasses Firestore rules entirely, same as every other
 * function in this file) to perform that one read server-side, and
 * returns only a boolean — never the platformAdmins document's
 * contents.
 *
 * IMPORTANT — this boolean is for UI purposes only (showing/hiding
 * the admin panel). It is NOT itself a security boundary: every
 * actual admin-privileged write (reports, moderationActions, role
 * changes, verification approvals, etc) is independently re-verified
 * against platformAdmins/{uid} directly inside firestore.rules for
 * that specific operation. A client that lied about this boolean
 * (impossible without modifying source, but worth stating precisely)
 * still could not perform any privileged write the rules didn't
 * already permit. This function only saves the client from needing a
 * server round-trip per privileged action just to know whether to
 * show the admin nav item at all.
 */
exports.checkAdminStatus = onAdminCall({ region: 'us-central1' }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) {
    throw new HttpsError('unauthenticated', 'You need to be signed in.')
  }

  try {
    const snap = await db().collection('platformAdmins').doc(uid).get()
    return { isAdmin: snap.exists }
  } catch (err) {
    console.error('[checkAdminStatus] unexpected error', { uid, message: err?.message, code: err?.code })
    // Fail closed — if the check itself fails, report not-admin
    // rather than admin. A false negative just means the admin nav
    // item stays hidden until retried; a false positive would be a
    // real (if UI-only) exposure.
    return { isAdmin: false }
  }
})

/**
 * Admin passcode system — a second, independent factor on top of
 * platformAdmins/{uid}, per explicit instruction: "the passcode is
 * the ADMIN PANEL LOCK, it is NOT a replacement for Firebase
 * authorization." Both functions below independently re-verify
 * platformAdmins/{uid} themselves — they never trust that the client
 * already passed ProtectedRoute's stage="admin" check, since a Cloud
 * Function must never assume a client-side guard was actually
 * enforced.
 *
 * Storage: adminConfig/passcode, a single Firestore document locked
 * to `allow read, write: if false` for every client (same pattern as
 * platformAdmins) — readable/writable only via these two functions'
 * Admin SDK access, which bypasses Firestore rules. The passcode
 * itself is never stored in plaintext: salted + hashed with Node's
 * built-in crypto.scryptSync, no new npm dependency needed, matching
 * "do not overengineer this."
 *
 * Session model, matching the explicit clarification exactly: no
 * server-side session token/expiry system at all. verifyAdminPasscode
 * simply returns { ok: true } on a correct passcode; the client keeps
 * an in-memory-only "unlocked" flag for the lifetime of that page
 * load (see useAdminSession.js) — never localStorage/sessionStorage,
 * so a refresh or new visit always re-locks, exactly as specified
 * ("do NOT automatically unlock because the browser previously
 * visited").
 */

const PASSCODE_DOC_PATH = ['adminConfig', 'passcode']

async function requirePlatformAdmin(uid) {
  const snap = await db().collection('platformAdmins').doc(uid).get()
  if (!snap.exists) {
    throw new HttpsError('permission-denied', 'Admin authorization required.')
  }
}

function hashPasscode(passcode, salt) {
  // scryptSync is part of Node's built-in crypto module — no new
  // dependency. 64-byte derived key is generous for a passcode
  // (bcrypt/scrypt-class strength), not the bare minimum.
  const crypto = require('crypto')
  return crypto.scryptSync(passcode, salt, 64).toString('hex')
}

/**
 * setAdminPasscode — creates the passcode the FIRST time (when no
 * adminConfig/passcode document exists yet), or resets it if one
 * already exists AND the caller is a platformAdmin (so an existing
 * admin can rotate the passcode later; this is not exposed in the
 * V1 UI per "keep it simple," but the function itself supports it
 * safely since it's already gated by requirePlatformAdmin either way).
 */
exports.setAdminPasscode = onAdminCall({ region: 'us-central1' }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) {
    throw new HttpsError('unauthenticated', 'You need to be signed in.')
  }
  await requirePlatformAdmin(uid)

  const { passcode } = request.data || {}
  if (!passcode || typeof passcode !== 'string' || passcode.length < 6) {
    throw new HttpsError('invalid-argument', 'Passcode must be at least 6 characters.')
  }

  try {
    const crypto = require('crypto')
    const salt = crypto.randomBytes(16).toString('hex')
    const hash = hashPasscode(passcode, salt)

    await db().collection(PASSCODE_DOC_PATH[0]).doc(PASSCODE_DOC_PATH[1]).set({
      hash,
      salt,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: uid
    })

    return { ok: true }
  } catch (err) {
    console.error('[setAdminPasscode] unexpected error', { uid, message: err?.message, code: err?.code })
    throw new HttpsError('internal', 'Could not save the passcode. Please try again.')
  }
})

/**
 * checkAdminPasscodeExists — lets the client know whether to show the
 * first-time "Set up your admin passcode" screen or the normal
 * "Enter your admin passcode" lock screen, without ever revealing
 * anything about the passcode itself.
 */
exports.checkAdminPasscodeExists = onAdminCall({ region: 'us-central1' }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) {
    throw new HttpsError('unauthenticated', 'You need to be signed in.')
  }
  await requirePlatformAdmin(uid)

  try {
    const snap = await db().collection(PASSCODE_DOC_PATH[0]).doc(PASSCODE_DOC_PATH[1]).get()
    return { exists: snap.exists }
  } catch (err) {
    console.error('[checkAdminPasscodeExists] unexpected error', { uid, message: err?.message, code: err?.code })
    // Fail toward showing the lock screen (exists: true) rather than
    // the setup screen — if this check itself is broken, offering a
    // fresh passcode-creation screen would silently let anyone who
    // reaches this point overwrite a real, working passcode without
    // ever proving they knew the old one.
    return { exists: true }
  }
})

/**
 * verifyAdminPasscode — the actual unlock check. No rate-limiting
 * state machine (per "add reasonable brute-force protection... if it
 * can be implemented without making the system unnecessarily
 * complex" — a full attempt-counter/lockout system was judged to
 * cross that line for a V1 that's already gated behind a real
 * Firebase-authenticated platformAdmin account; the passcode is a
 * second factor for an already-authorized identity, not a public
 * login form). Cloud Functions' own per-user invocation limits and
 * the fact this is unreachable without already being a signed-in
 * platformAdmin provide meaningful practical friction without adding
 * new moving parts.
 */
exports.verifyAdminPasscode = onAdminCall({ region: 'us-central1' }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) {
    throw new HttpsError('unauthenticated', 'You need to be signed in.')
  }
  await requirePlatformAdmin(uid)

  const { passcode } = request.data || {}
  if (!passcode || typeof passcode !== 'string') {
    throw new HttpsError('invalid-argument', 'Missing passcode.')
  }

  try {
    const snap = await db().collection(PASSCODE_DOC_PATH[0]).doc(PASSCODE_DOC_PATH[1]).get()
    if (!snap.exists) {
      throw new HttpsError('failed-precondition', 'No passcode has been set up yet.')
    }
    const { hash, salt } = snap.data()
    const attemptHash = hashPasscode(passcode, salt)

    // Constant-time comparison — avoids leaking timing information
    // about how many leading characters matched.
    const crypto = require('crypto')
    const a = Buffer.from(hash, 'hex')
    const b = Buffer.from(attemptHash, 'hex')
    const match = a.length === b.length && crypto.timingSafeEqual(a, b)

    return { ok: match }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[verifyAdminPasscode] unexpected error', { uid, message: err?.message, code: err?.code })
    throw new HttpsError('internal', 'Could not verify the passcode. Please try again.')
  }
})

/**
 * =====================================================================
 * SIMPLIFIED ADMIN AUTH — replaces the platformAdmins/checkAdminStatus/
 * useIsAdmin chain for /admin access, per explicit architectural
 * pivot. The admin password is now the ONLY gate on the admin login
 * screen itself — no Firebase-role prerequisite to even reach it.
 *
 * HONEST TRADE-OFF, stated plainly rather than silently accepted:
 * because setAdminPassword (first-time setup) has no platformAdmins
 * prerequisite anymore, ANY authenticated Campinity user who visits
 * /admin before you personally set the password could set it first
 * and lock you out. This is the direct, necessary consequence of
 * removing the platformAdmins prerequisite, which was explicitly
 * requested ("a normal user should be able to open /admin... they
 * should NOT need platformAdmins UID setup"). The mitigation is
 * operational, not architectural: set the password yourself
 * immediately after deploying this, before telling anyone (including
 * trusted friends) that /admin exists — matching "I will personally
 * create the password the first time" exactly.
 *
 * Storage: adminSession/config (password hash+salt) and
 * adminSession/tokens/{token} (active sessions), both locked to
 * `allow read, write: if false` in firestore.rules — only these
 * Cloud Functions (Admin SDK, bypasses rules) ever touch them.
 *
 * Session model: on successful password verification, a random
 * opaque token is generated and stored server-side with a 4-hour
 * expiry. The client holds this token in memory only (see
 * useAdminSession.js) — never localStorage, per explicit instruction
 * ("do not automatically trust a previous localStorage flag"). Every
 * privileged admin action (adminResolveReport below, and any future
 * ones) takes this token as a parameter and independently verifies
 * it server-side before performing the actual Firestore write via
 * the Admin SDK — this is what makes "normal users cannot perform
 * admin operations merely by knowing the frontend route" true even
 * though platformAdmins is no longer checked: the token itself, not
 * a client-side flag, is what a real admin action now requires.
 * =====================================================================
 */

const ADMIN_SESSION_TTL_MS = 4 * 60 * 60 * 1000 // 4 hours

function adminConfigDoc() {
  return db().collection('adminSession').doc('config')
}

function adminTokenDoc(token) {
  return db().collection('adminSession').doc('tokens').collection('items').doc(token)
}

async function hashSecret(value, salt) {
  const crypto = require('crypto')
  const { promisify } = require('util')
  const scryptAsync = promisify(crypto.scrypt)
  const derivedKey = await scryptAsync(value, salt, 64)
  return derivedKey.toString('hex')
}

/**
 * Verifies a session token passed from the client, throwing if it's
 * missing, unknown, or expired. Used by every privileged admin action
 * function — the actual, real security boundary for this new
 * architecture, replacing platformAdmins' role for this feature.
 */
async function requireValidAdminSession(sessionToken, request) {
  // Device-bound since API v2: verifies the session AND a fresh signature
  // from the enrolled device's key over this exact request (adminDevice.js).
  return deviceAuth().requireValidAdminSession(sessionToken, request)
}

let deviceAuthInstance = null
function deviceAuth() {
  if (!deviceAuthInstance) {
    const { makeAdminDeviceAuth } = require('./adminDevice.js')
    deviceAuthInstance = makeAdminDeviceAuth({ db, admin, HttpsError, logAdminAction, hashSecret, adminConfigDoc })
  }
  return deviceAuthInstance
}

/**
 * checkAdminPasswordExists — any authenticated Campinity user may
 * call this (no platformAdmins check), matching "a normal user should
 * be able to open /admin." Only reveals whether setup has happened,
 * never anything about the password itself.
 */
exports.checkAdminPasswordExists = onAdminCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'You need to be signed in.')
  }
  try {
    const snap = await adminConfigDoc().get()
    return { exists: snap.exists }
  } catch (err) {
    console.error('[checkAdminPasswordExists] unexpected error', { message: err?.message, code: err?.code })
    // Generic message: internal error details stay in server logs (above).
    throw new HttpsError('internal', 'Could not check the admin setup. Please try again.')
  }
})

/**
 * setAdminPassword — first-time setup ONLY. Refuses if a password
 * already exists (returns failed-precondition), so this can never be
 * used to silently overwrite a real admin's password without a
 * separate, explicit reset mechanism (not built in this pass — not
 * requested, and adding one now would be exactly the
 * over-engineering the brief warns against).
 */
exports.setAdminPassword = onAdminCall({ region: 'us-central1' }, async (request) => {
  console.log('[setAdminPassword][1] callable entered')
  const uid = request.auth?.uid
  if (!uid) {
    throw new HttpsError('unauthenticated', 'You need to be signed in.')
  }
  console.log('[setAdminPassword][2] auth verified', { uid })

  const { password } = request.data || {}
  if (!password || typeof password !== 'string' || password.length < 8) {
    throw new HttpsError('invalid-argument', 'Password must be at least 8 characters.')
  }
  console.log('[setAdminPassword][5] password validation started/passed')

  try {
    const existing = await adminConfigDoc().get()
    console.log('[setAdminPassword][3] existing-password check completed', { alreadyExists: existing.exists })
    if (existing.exists) {
      throw new HttpsError('failed-precondition', 'An admin password is already set.')
    }

    const crypto = require('crypto')
    const salt = crypto.randomBytes(16).toString('hex')
    const hash = await hashSecret(password, salt)
    console.log('[setAdminPassword][6] password hash completed')

    console.log('[setAdminPassword][7] Firestore write started')
    await adminConfigDoc().set({
      hash,
      salt,
      createdAt: FieldValue.serverTimestamp(),
      createdByUid: uid
    })
    console.log('[setAdminPassword][8] Firestore write completed')

    console.log('[setAdminPassword][9] returning success')
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[setAdminPassword] unexpected error', {
      uid,
      name: err?.name,
      code: err?.code,
      message: err?.message,
      stack: err?.stack
    })
    throw new HttpsError('internal', 'Could not set the admin password. Please try again.')
  }
})

/**
 * adminLogin — verifies the password and, on success, issues a
 * short-lived session token. This token, not any Firebase role, is
 * what every subsequent privileged admin action actually requires.
 */
exports.adminLogin = onAdminCall({ region: 'us-central1' }, (request) => deviceAuth().login(request))

/**
 * Step 2 of admin sign-in: the enrolled device signs the single-use
 * challenge from adminLogin; only then is a session issued.
 */
exports.adminLoginFinish = onAdminCall({ region: 'us-central1' }, (request) => deviceAuth().loginFinish(request))

/**
 * adminLogout — explicit session invalidation (session stored hashed).
 */
exports.adminLogout = onAdminCall({ region: 'us-central1' }, (request) => deviceAuth().logout(request))

/**
 * adminResolveReport — the first real privileged admin action built
 * on this new architecture, as a working template for any future
 * ones. Requires a valid session token (requireValidAdminSession
 * above), NOT platformAdmins — this is the actual replacement
 * security boundary. Uses the Admin SDK directly (bypasses
 * firestore.rules entirely, which is fine and expected here — the
 * token check above is what's actually gating this, same as every
 * other function in this file already does for its own operation).
 *
 * Field names/shape match reportService.js's real, confirmed schema
 * (reporterUid, targetType, status, reviewedBy, reviewedAt,
 * moderationAction) — not invented independently of it.
 */
exports.adminResolveReport = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, reportId, status, moderationAction } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)

  if (!reportId || !['resolved', 'dismissed'].includes(status)) {
    throw new HttpsError('invalid-argument', 'Missing reportId or invalid status.')
  }

  try {
    const reportRef = db().collection('reports').doc(reportId)
    const reportSnap = await reportRef.get()
    if (!reportSnap.exists) {
      throw new HttpsError('not-found', 'This report no longer exists.')
    }
    if (reportSnap.data().status !== 'pending') {
      throw new HttpsError('failed-precondition', `This report was already ${reportSnap.data().status}.`)
    }

    await reportRef.update({
      status,
      reviewedAt: FieldValue.serverTimestamp(),
      moderationAction: moderationAction || status,
      reviewedByAdminSession: true // marks this as reviewed via the admin-session path, not a platformAdmins uid, for audit clarity
    })
    // Previously the one admin mutation with no audit entry.
    await logAdminAction({
      adminUid: session.createdByUid,
      action: status === 'resolved' ? 'report_resolved' : 'report_dismissed',
      targetType: 'report',
      targetId: reportId,
      targetUid: reportSnap.data().targetOwnerUid || null,
      reason: moderationAction || null
    })

    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminResolveReport] unexpected error', { reportId, message: err?.message, code: err?.code })
    throw new HttpsError('internal', 'Could not update this report. Please try again.')
  }
})

/**
 * adminListReports — the read-side counterpart to adminResolveReport,
 * added because getReportsPage (the existing client-side read) is
 * still gated by firestore.rules' platformAdmins check — a trusted
 * friend who only has the admin password (no platformAdmins entry)
 * would see empty or wrong results calling it directly. This
 * function requires the same session token as adminResolveReport and
 * reads via the Admin SDK, bypassing that rule entirely — the
 * correct, complete fix, not just fixing the write side and leaving
 * the read side silently broken for exactly the audience this whole
 * pivot was for.
 */
exports.adminListReports = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, status, pageSize, cursor } = request.data || {}
  await requireValidAdminSession(sessionToken, request)

  const limitCount = Math.min(Math.max(Number(pageSize) || 30, 1), 100)

  try {
    let q = db()
      .collection('reports')
      .where('status', '==', status || 'pending')
      .orderBy('createdAt', 'desc')
      .limit(limitCount)
    // Cursor = id of the last report on the previous page (read-only pagination).
    if (typeof cursor === 'string' && cursor) {
      const after = await db().collection('reports').doc(cursor).get()
      if (after.exists) q = q.startAfter(after)
    }
    const snap = await q.get()

    // Names (not emails) of reporters and reported owners, so moderators
    // don't have to work from raw UIDs. Read-only batched lookup.
    const uids = [...new Set(snap.docs.flatMap((d) => [d.data().reporterUid, d.data().targetOwnerUid]).filter((u) => typeof u === 'string' && u))]
    const people = uids.length ? await db().getAll(...uids.map((u) => db().collection('users').doc(u))) : []
    const nameOf = new Map(people.filter((u) => u.exists).map((u) => [u.id, { displayName: u.data().displayName || '', username: u.data().username || '' }]))

    return {
      reports: snap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        reporter: nameOf.get(d.data().reporterUid) || null,
        targetOwner: nameOf.get(d.data().targetOwnerUid) || null
      })),
      nextCursor: snap.size === limitCount ? snap.docs[snap.docs.length - 1].id : null
    }
  } catch (err) {
    console.error('[adminListReports] unexpected error', { status, message: err?.message, code: err?.code })
    throw new HttpsError('internal', 'Could not load reports. Please try again.')
  }
})

/**
 * =====================================================================
 * ADMIN PANEL — PHOTO VERIFICATION, COLLEGE REQUESTS, MODERATION,
 * LOST & FOUND, MARKETPLACE, NOTIFICATIONS, AUDIT LOG, OVERVIEW
 * =====================================================================
 * Every function below follows the exact adminResolveReport/
 * adminListReports template directly above: requireValidAdminSession
 * (sessionToken) is the real security boundary — not platformAdmins,
 * see that section's own comment for why — and every read/write uses
 * the Admin SDK, which bypasses firestore.rules entirely (intentional:
 * the token check is what's actually gating this, same as everything
 * else in this file already does for its own operation).
 *
 * Confirmed directly, not assumed: verificationRequests, collegeRequests
 * and moderationActions have NO client read/write rule for admin
 * purposes in firestore.rules (verificationRequests only lets the
 * submitter read their own doc; collegeRequests and moderationActions
 * have no admin branch at all) — which is exactly why
 * VerificationRequestsAdminPage.jsx/CollegeRequestsAdminPage.jsx's
 * existing client-SDK reads/writes (and moderationService.js's
 * logModerationAction) no longer work for anyone, platformAdmin or
 * not. No firestore.rules changes were made or needed for any of this:
 * Cloud Functions using the Admin SDK were never subject to those
 * rules in the first place.
 *
 * Every mutating action below calls logAdminAction() — writing to the
 * SAME moderationActions collection reviewReport's own
 * logModerationAction() (moderationService.js) already targets, not a
 * second parallel audit system.
 */

async function logAdminAction({ adminUid, action, targetType, targetId, targetUid, reason }) {
  try {
    await db().collection('moderationActions').add({
      adminUid: adminUid || null,
      action,
      targetType: targetType || null,
      targetId: targetId || null,
      targetUid: targetUid || null,
      reportId: null,
      reason: reason || null,
      viaAdminSession: true,
      createdAt: FieldValue.serverTimestamp()
    })
  } catch (err) {
    // Never let a failed audit-log write undo or block the real admin
    // action that already succeeded — logged server-side for
    // investigation instead.
    console.error('[logAdminAction] failed to write audit entry', { action, message: err?.message })
  }
}

/**
 * =====================================================================
 * GAMIFICATION (Admin-SDK side) — the two reputation events that only
 * ever happen through an admin action (campus verification approval,
 * moderation penalties), so they're applied here rather than from the
 * browser. These CANNOT import src/gamification/config.js — this
 * functions/ package is a separate Node module tree with no build step
 * wiring it to the client bundle — so the three constants below are a
 * deliberate, disclosed duplication of config.js's REPUTATION_
 * VERIFIED_CAMPUS_BONUS / REPUTATION_MODERATION_PENALTY. If those
 * change on the client, update them here too.
 *
 * Both helpers write directly to userProgress/{uid} with the Admin SDK,
 * which bypasses firestore.rules entirely (no client-side trust issue),
 * and log a matching xpLog entry so getReputationBreakdown() on the
 * client sees these events in the same place it sees everything else.
 * =====================================================================
 */
const REPUTATION_VERIFIED_CAMPUS_BONUS = 50
const REPUTATION_MODERATION_PENALTY = { restricted: -30, suspended: -75 }

async function applyVerifiedCampusReputationBonus(uid) {
  if (!uid) return
  const progressRef = db().collection('userProgress').doc(uid)
  const dedupeKey = 'campus_verified_bonus'

  try {
    const alreadyAwarded = await db()
      .collection('xpLog').doc(uid).collection('entries')
      .where('dedupeKey', '==', dedupeKey).limit(1).get()
    if (!alreadyAwarded.empty) return

    await progressRef.set(
      {
        verifiedCampus: true,
        reputationScore: FieldValue.increment(REPUTATION_VERIFIED_CAMPUS_BONUS),
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    )
    await db().collection('xpLog').doc(uid).collection('entries').add({
      activityType: 'campus_verified_bonus',
      xpAwarded: 0,
      pointsAwarded: 0,
      reputationAwarded: REPUTATION_VERIFIED_CAMPUS_BONUS,
      dedupeKey,
      metadata: {},
      createdAt: FieldValue.serverTimestamp()
    })
  } catch (err) {
    // Non-fatal — verification itself must still succeed even if this
    // bonus write fails; logged for follow-up rather than surfaced to
    // the admin as an error on an otherwise-successful approval.
    console.error('[applyVerifiedCampusReputationBonus] failed', { uid, message: err?.message })
  }
}

/**
 * Applies a one-time reputation penalty when a user's moderationStatus
 * transitions to 'restricted' or 'suspended'. Deduped per (uid, status)
 * so the SAME status can never double-penalize (e.g. two reports both
 * resulting in "restricted"), but escalating restricted -> suspended
 * penalizes again since that's a materially worse outcome. Reversing a
 * status back to 'active' does NOT reverse this penalty — treated as a
 * historical mark, not a toggle, since nothing in this schema tracks
 * "this specific penalty was later undone."
 */
async function applyModerationReputationPenalty(uid, status) {
  const delta = REPUTATION_MODERATION_PENALTY[status]
  if (!uid || !delta) return
  const dedupeKey = `moderation_penalty_${uid}_${status}`

  try {
    const alreadyApplied = await db()
      .collection('xpLog').doc(uid).collection('entries')
      .where('dedupeKey', '==', dedupeKey).limit(1).get()
    if (!alreadyApplied.empty) return

    await db().collection('userProgress').doc(uid).set(
      {
        reputationScore: FieldValue.increment(delta),
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    )
    await db().collection('xpLog').doc(uid).collection('entries').add({
      activityType: 'moderation_penalty',
      xpAwarded: 0,
      pointsAwarded: 0,
      reputationAwarded: delta,
      dedupeKey,
      metadata: { status },
      createdAt: FieldValue.serverTimestamp()
    })
  } catch (err) {
    console.error('[applyModerationReputationPenalty] failed', { uid, status, message: err?.message })
  }
}

/**
 * adminGetOverviewCounts — real counts via Firestore's count() aggregation
 * (one small read per collection, not a full document fetch), replacing
 * AdminOverviewPage.jsx's "Unavailable" placeholders with real numbers.
 *
 * Extended (admin Overview dashboard upgrade) with two more cheap counts
 * on the SAME function rather than a second one — `newUsersToday` (a
 * range count() on users.createdAt, which createInitialUserDoc has
 * written on every signup since that field existed) and
 * `marketplaceListings` (a plain unfiltered count() on products — there
 * is no "pending moderation" queue for Marketplace, just hide/unhide on
 * any listing, so a total count is the only honest metric here). Both
 * are additive: the response shape only grows, nothing existing changes,
 * so AdminOverviewPage.jsx's older-if-not-yet-redeployed callers keep
 * working exactly as before.
 */
exports.adminGetOverviewCounts = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken } = request.data || {}
  await requireValidAdminSession(sessionToken, request)

  const countOf = async (path, field, value) => {
    let ref = db().collection(path)
    if (field) ref = ref.where(field, '==', value)
    const snap = await ref.count().get()
    return snap.data().count
  }

  const countSince = async (path, field, sinceDate) => {
    const snap = await db()
      .collection(path)
      .where(field, '>=', Timestamp.fromDate(sinceDate))
      .count()
      .get()
    return snap.data().count
  }

  try {
    const startOfTodayUtc = new Date()
    startOfTodayUtc.setUTCHours(0, 0, 0, 0)

    const [reports, verification, college, lostFound, totalUsers, verifiedUsers, newUsersToday, marketplaceListings] =
      await Promise.all([
        countOf('reports', 'status', 'pending'),
        countOf('verificationRequests', 'status', 'pending'),
        countOf('collegeRequests', 'status', 'pending'),
        countOf('lostFound', 'status', 'active'),
        countOf('users'),
        countOf('users', 'verifiedCampus', true),
        countSince('users', 'createdAt', startOfTodayUtc),
        countOf('products')
      ])
    return { reports, verification, college, lostFound, totalUsers, verifiedUsers, newUsersToday, marketplaceListings }
  } catch (err) {
    console.error('[adminGetOverviewCounts] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not load overview stats. Please try again.')
  }
})

/**
 * =====================================================================
 * PHOTO VERIFICATION — verificationRequests/{requestId}, created by
 * submitVerificationRequest (verificationService.js) during the
 * college_id campus-verification path. Approval flips
 * users/{uid}.verifiedCampus to true; rejection only touches the
 * request, matching reviewVerificationRequest's original (now
 * client-side-dead) semantics exactly, just performed via Admin SDK
 * instead.
 * =====================================================================
 */
/**
 * ROOT CAUSE of "already-approved requests reappearing as pending"
 * (Bug 1): the status field itself is fine, and adminReviewVerificationRequest
 * (the actual approve/reject action below) correctly flips it — that
 * write was never broken. The real gap is a SECOND, independent path
 * that also sets verifiedCampus: adminSetUserVerification (the direct
 * search-based verify/revoke toggle on the User Verification page) has
 * no knowledge of any verificationRequests document at all — verifying
 * someone that way leaves their original submitted request sitting at
 * status: 'pending' forever, even though the user is already verified.
 * That's the exact scenario reported: verified via one page, but their
 * old request keeps showing up as pending on this one.
 *
 * Fixed at both ends: adminSetUserVerification (below) now also closes
 * out any pending request(s) for that uid when verifying someone
 * directly. This function self-heals any request already left stale by
 * that gap before this fix existed — for each pending request found,
 * if the user is already verifiedCampus: true, it's auto-resolved
 * (status -> 'approved', same fields the real approval path writes)
 * and excluded from what's returned, instead of just being hidden on
 * the client. This is a real write correcting real data, not a fake
 * fallback — a genuinely pending request for a not-yet-verified user is
 * completely unaffected.
 */
exports.adminListVerificationRequests = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  const limitCount = Math.min(Math.max(Number(pageSize) || 30, 1), 100)

  // READ-ONLY. This used to auto-approve (write) any pending request whose
  // user was already verified, every time the list was opened. A list
  // request must never change a verification record: such requests are
  // now returned flagged (alreadyVerified) and resolved only by an
  // explicit adminReviewVerificationRequest decision.
  try {
    const snap = await db()
      .collection('verificationRequests')
      .where('status', '==', 'pending')
      .orderBy('createdAt', 'desc')
      .limit(limitCount)
      .get()

    const requests = await Promise.all(
      snap.docs.map(async (d) => {
        const data = d.data()
        const [userSnap, collegeSnap] = await Promise.all([
          db().collection('users').doc(data.uid).get().catch(() => null),
          data.collegeId ? db().collection('colleges').doc(data.collegeId).get().catch(() => null) : Promise.resolve(null)
        ])
        const userData = userSnap && userSnap.exists ? userSnap.data() : null
        return {
          id: d.id,
          uid: data.uid,
          collegeId: data.collegeId || null,
          documentPath: data.documentPath,
          createdAt: data.createdAt,
          displayName: userData?.displayName || userData?.fullName || 'Unknown user',
          username: userData?.username || '',
          collegeName: collegeSnap && collegeSnap.exists ? collegeSnap.data().name : '',
          alreadyVerified: userData?.verifiedCampus === true,
          legalHold: data.legalHold === true,
          legalHoldReason: data.legalHold === true ? (data.legalHoldReason || null) : null
        }
      })
    )

    return { requests }
  } catch (err) {
    console.error('[adminListVerificationRequests] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not load verification requests. Please try again.')
  }
})

/**
 * ROOT CAUSE of "Unable to load verification image": this previously
 * called bucket().file(documentPath).getSignedUrl() — which, under the
 * hood, needs to RSA-sign the URL, and Cloud Functions v2 runs under
 * the project's default compute service account
 * (NNN-compute@developer.gserviceaccount.com — confirmed directly from
 * this function's own deployed service config), which does not have a
 * private key to sign with locally. Signing then requires calling the
 * IAM Credentials API's signBlob on itself, which needs the
 * "Service Account Token Creator" role bound to that same service
 * account — not granted by default. Without it, getSignedUrl() throws,
 * the catch block below converts that into a generic 'internal' error,
 * and VerificationReviewModal.jsx's catch turns that into "Unable to
 * load verification image."
 *
 * Fixed by never generating a URL at all: the Admin SDK downloads the
 * file's bytes directly (a plain object-read, which the Admin SDK
 * always has — no signing, no extra IAM role, same "bypasses Storage
 * rules the same way Admin SDK reads already bypass Firestore rules"
 * pattern every other function in this file already relies on) and
 * returns them as a base64 data URI in the callable's own response.
 * The image bytes travel through the SAME already-authenticated,
 * session-gated callable channel — never a fetchable Storage URL of
 * any kind, short-lived or not. Storage rules are untouched; nothing
 * about this makes the document more widely accessible than before.
 * Works identically for old and new verification requests — this reads
 * whatever `documentPath` already points at, regardless of when it was
 * submitted.
 */
exports.adminGetVerificationDocumentUrl = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, documentPath } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  if (!documentPath || typeof documentPath !== 'string') {
    throw new HttpsError('invalid-argument', 'Missing document path.')
  }
  try {
    const file = bucket().file(documentPath)
    const [exists] = await file.exists()
    if (!exists) throw new HttpsError('not-found', 'This document could not be found.')

    const [metadata] = await file.getMetadata()
    // Callable function responses top out around 10MB; base64 inflates
    // size by ~4/3, so this caps the SOURCE file well under that with
    // real margin for JSON overhead — generous for a phone-camera ID
    // photo, not unbounded, and a real stated limit rather than a
    // silent failure for an oversized legacy upload.
    const MAX_SOURCE_BYTES = 6 * 1024 * 1024
    if (Number(metadata.size) > MAX_SOURCE_BYTES) {
      throw new HttpsError('resource-exhausted', 'This document is too large to preview.')
    }

    const [buffer] = await file.download()
    const contentType = metadata.contentType || 'image/jpeg'
    return { url: `data:${contentType};base64,${buffer.toString('base64')}` }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminGetVerificationDocumentUrl] unexpected error', { documentPath, message: err?.message })
    throw new HttpsError('internal', 'Could not load this document. Please try again.')
  }
})

exports.adminReviewVerificationRequest = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, requestId, decision, reason } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!requestId || !['approved', 'rejected'].includes(decision)) {
    throw new HttpsError('invalid-argument', 'Missing requestId or invalid decision.')
  }
  // Optional, only meaningful on rejection — an approval has nothing to
  // explain. Free text, capped generously; the client's own preset
  // reasons (Image unclear / ID doesn't match / etc.) are just strings
  // like any other, not a separate enum this function needs to know.
  const trimmedReason = typeof reason === 'string' ? reason.trim().slice(0, 200) : ''

  try {
    const reqRef = db().collection('verificationRequests').doc(requestId)
    let targetUid = null

    await db().runTransaction(async (tx) => {
      const snap = await tx.get(reqRef)
      if (!snap.exists) throw new HttpsError('not-found', 'This request no longer exists.')
      const data = snap.data()
      if (data.status !== 'pending') {
        throw new HttpsError('failed-precondition', `This request was already ${data.status}.`)
      }
      targetUid = data.uid

      if (decision === 'approved') {
        // Phase 4A (WS4, decision D4): record WHICH college was verified. The
        // reviewed request's college wins (the student may have changed their
        // profile after submitting); older requests without one fall back to
        // the profile's. If the profile shows another or no college, it is set
        // to the verified one. firestore.rules then freezes it while verified.
        const userRef = db().collection('users').doc(data.uid)
        const userSnap = await tx.get(userRef)
        const profile = userSnap.exists ? userSnap.data() : {}
        const verifiedCollegeId = (typeof data.collegeId === 'string' && data.collegeId) || profile.collegeId || null
        const userUpdate = { verifiedCampus: true, verifiedCollegeId }
        if (verifiedCollegeId && profile.collegeId !== verifiedCollegeId) {
          const collegeSnap = await tx.get(db().collection('colleges').doc(verifiedCollegeId))
          userUpdate.collegeId = verifiedCollegeId
          if (collegeSnap.exists && collegeSnap.data().name) userUpdate.college = collegeSnap.data().name
        }
        tx.update(userRef, userUpdate)
      }
      const update = {
        status: decision,
        reviewedAt: FieldValue.serverTimestamp(),
        reviewedByAdminSession: true
      }
      if (decision === 'rejected' && trimmedReason) update.rejectionReason = trimmedReason
      tx.update(reqRef, update)
    })

    if (decision === 'approved' && targetUid) {
      await applyVerifiedCampusReputationBonus(targetUid)
    }
    if (targetUid) {
      await sendSystemNotification(targetUid, {
        type: decision === 'approved' ? 'verification_approved' : 'verification_rejected',
        rejectionReason: decision === 'rejected' ? trimmedReason || null : null
      })
    }

    await logAdminAction({
      adminUid: session.createdByUid,
      action: decision === 'approved' ? 'verification_approved' : 'verification_rejected',
      targetType: 'verificationRequest',
      targetId: requestId,
      targetUid,
      reason: decision === 'rejected' ? trimmedReason || null : null
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminReviewVerificationRequest] unexpected error', { requestId, message: err?.message })
    throw new HttpsError('internal', 'Could not update this request. Please try again.')
  }
})

/**
 * =====================================================================
 * VERIFIED CAMPUS CERTIFICATES — users/{uid}/achievementSubmissions/{id}
 * (created client-side, mirroring submitVerificationRequest's exact
 * shape: a unique-per-submission Storage path under
 * achievementCertificates/{uid}/{submissionId}/..., only the
 * `documentPath` stored in Firestore, never a public download URL) and
 * users/{uid}/verifiedAchievements/{id} (Admin-SDK-only, created here
 * on approval — never client-writable, so a user can never self-award
 * an official achievement). Preview reuses the EXISTING
 * adminGetVerificationDocumentUrl function unchanged below — it already
 * takes an arbitrary documentPath and returns a base64 data URI, so no
 * second preview function was needed for this feature.
 *
 * The submission doc id itself is the anti-farming mechanism: the
 * client derives it deterministically from (title, issuer, year) via a
 * slug (see achievementService.js), so re-submitting the exact same
 * achievement twice is structurally a Firestore "already exists" case
 * — firestore.rules blocks both overwriting an existing submission
 * (create-only) and ever updating one, so the same certificate can
 * never be resubmitted to farm a second review/reward.
 * =====================================================================
 */
async function sendSystemNotification(uid, data) {
  try {
    const { type, ...rest } = data || {}
    await notificationEngine().notify({ recipientUid: uid, type, data: rest })
  } catch (err) {
    console.error('[sendSystemNotification] failed', { uid, type: data?.type, message: err?.message })
  }
}

exports.adminListAchievementSubmissions = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, status, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  const limitCount = Math.min(Math.max(Number(pageSize) || 30, 1), 100)
  const statusFilter = ['pending', 'approved', 'rejected'].includes(status) ? status : 'pending'

  try {
    const snap = await db()
      .collectionGroup('achievementSubmissions')
      .where('status', '==', statusFilter)
      .orderBy('submittedAt', 'desc')
      .limit(limitCount)
      .get()

    const submissions = await Promise.all(
      snap.docs.map(async (d) => {
        const data = d.data()
        const uid = d.ref.parent.parent.id
        const [userSnap, collegeSnap] = await Promise.all([
          db().collection('users').doc(uid).get().catch(() => null),
          data.collegeId ? db().collection('colleges').doc(data.collegeId).get().catch(() => null) : Promise.resolve(null)
        ])
        const userData = userSnap && userSnap.exists ? userSnap.data() : null

        return {
          id: d.id,
          uid,
          title: data.title || '',
          issuer: data.issuer || '',
          category: data.category || 'other',
          year: data.year || null,
          description: data.description || '',
          documentPath: data.documentPath || null,
          fileType: data.fileType || null,
          status: data.status,
          submittedAt: data.submittedAt,
          rejectionReason: data.rejectionReason || null,
          displayName: userData?.displayName || userData?.fullName || 'Unknown user',
          username: userData?.username || '',
          profilePhoto: userData?.profilePhoto || '',
          collegeName: collegeSnap && collegeSnap.exists ? collegeSnap.data().name : ''
        }
      })
    )

    return { submissions }
  } catch (err) {
    console.error('[adminListAchievementSubmissions] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not load achievement submissions. Please try again.')
  }
})

exports.adminReviewAchievementSubmission = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, uid, submissionId, decision, reason } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!uid || !submissionId || !['approved', 'rejected'].includes(decision)) {
    throw new HttpsError('invalid-argument', 'Missing uid/submissionId or invalid decision.')
  }
  const trimmedReason = typeof reason === 'string' ? reason.trim().slice(0, 200) : ''

  try {
    const subRef = db().collection('users').doc(uid).collection('achievementSubmissions').doc(submissionId)
    let submissionData = null

    await db().runTransaction(async (tx) => {
      const snap = await tx.get(subRef)
      if (!snap.exists) throw new HttpsError('not-found', 'This submission no longer exists.')
      const data = snap.data()
      if (data.status !== 'pending') {
        throw new HttpsError('failed-precondition', `This submission was already ${data.status}.`)
      }
      submissionData = data

      if (decision === 'approved') {
        // Doc id reused from the submission — the same "doc id as
        // idempotency key" pattern userBadges/{uid}/earned already
        // uses, so re-approving (which can't happen anyway, status is
        // checked above) could never create a duplicate record.
        const achievementRef = db().collection('users').doc(uid).collection('verifiedAchievements').doc(submissionId)
        tx.set(achievementRef, {
          title: data.title,
          issuer: data.issuer,
          collegeId: data.collegeId || null,
          category: data.category || 'other',
          year: data.year || null,
          description: data.description || '',
          verified: true,
          verifiedAt: FieldValue.serverTimestamp(),
          verifiedBy: session.createdByUid,
          relatedSubmissionId: submissionId,
          earnedAt: FieldValue.serverTimestamp(),
          seen: false
        })
      }

      const update = {
        status: decision,
        reviewedAt: FieldValue.serverTimestamp(),
        reviewedByAdminSession: true
      }
      if (decision === 'rejected' && trimmedReason) update.rejectionReason = trimmedReason
      tx.update(subRef, update)
    })

    if (decision === 'approved') {
      await sendSystemNotification(uid, {
        type: 'achievement_verified',
        achievementId: submissionId,
        achievementTitle: submissionData?.title || 'Achievement'
      })
    } else {
      await sendSystemNotification(uid, {
        type: 'achievement_rejected',
        achievementTitle: submissionData?.title || 'Achievement',
        rejectionReason: trimmedReason || null
      })
    }

    await logAdminAction({
      adminUid: session.createdByUid,
      action: decision === 'approved' ? 'achievement_verified' : 'achievement_rejected',
      targetType: 'achievementSubmission',
      targetId: submissionId,
      targetUid: uid,
      reason: decision === 'rejected' ? trimmedReason || null : null
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminReviewAchievementSubmission] unexpected error', { uid, submissionId, message: err?.message })
    throw new HttpsError('internal', 'Could not update this submission. Please try again.')
  }
})

/**
 * =====================================================================
 * COLLEGE REQUESTS — collegeRequests/{requestId}, created by
 * AddCollegePage.jsx. Approval logic ported line-for-line from
 * collegeRequestService.js's reviewCollegeRequest (same slug-dedup
 * transaction, same "never overwrite an existing college" guarantee),
 * just performed via Admin SDK since that function's client-SDK path
 * is unreachable under the current rules (collegeRequests has no
 * client read/write rule for anyone).
 * =====================================================================
 */
function slugifyCollegeNameServer(name) {
  const STOPWORDS = new Set(['of', 'and', 'the', '&'])
  return (name || '')
    .trim()
    .toLowerCase()
    .replace(/['']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !STOPWORDS.has(word))
    .join('-')
}

function parseLocationServer(location) {
  const parts = (location || '').split(',').map((p) => p.trim()).filter(Boolean)
  if (parts.length >= 2) return { city: parts[0], state: parts[1] }
  if (parts.length === 1) return { city: parts[0], state: '' }
  return { city: '', state: '' }
}

exports.adminListCollegeRequests = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  const limitCount = Math.min(Math.max(Number(pageSize) || 30, 1), 100)

  try {
    const snap = await db().collection('collegeRequests').where('status', '==', 'pending').limit(limitCount).get()
    return { requests: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }
  } catch (err) {
    console.error('[adminListCollegeRequests] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not load college requests. Please try again.')
  }
})

exports.adminReviewCollegeRequest = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, requestId, decision } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!requestId || !['approved', 'rejected'].includes(decision)) {
    throw new HttpsError('invalid-argument', 'Missing requestId or invalid decision.')
  }

  try {
    const reqRef = db().collection('collegeRequests').doc(requestId)

    await db().runTransaction(async (tx) => {
      const snap = await tx.get(reqRef)
      if (!snap.exists) throw new HttpsError('not-found', 'This request no longer exists.')
      const data = snap.data()
      if (data.status !== 'pending') {
        throw new HttpsError('failed-precondition', `This request was already ${data.status}.`)
      }

      if (decision === 'approved') {
        const slug = slugifyCollegeNameServer(data.name)
        const collegeRef = db().collection('colleges').doc(slug)
        const existing = await tx.get(collegeRef)
        if (!existing.exists) {
          const { city, state } = parseLocationServer(data.location)
          tx.set(collegeRef, {
            name: data.name,
            nameLower: (data.name || '').trim().toLowerCase(),
            city,
            cityLower: city.toLowerCase(),
            state,
            stateLower: state.toLowerCase(),
            verified: false
          })
        }
        // Already exists — deliberately no write, matching "must NOT
        // be deleted, renamed, overwritten, or duplicated."
      }
      tx.update(reqRef, { status: decision })
    })

    await logAdminAction({
      adminUid: session.createdByUid,
      action: decision === 'approved' ? 'college_request_approved' : 'college_request_rejected',
      targetType: 'collegeRequest',
      targetId: requestId
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminReviewCollegeRequest] unexpected error', { requestId, message: err?.message })
    throw new HttpsError('internal', 'Could not update this request. Please try again.')
  }
})

/**
 * =====================================================================
 * USER VERIFICATION — deliberately distinct from Photo Verification
 * above: that section reviews the QUEUE of pending ID-document
 * submissions; this is a direct search/lookup over the real `users`
 * collection (already client-readable, so the search itself doesn't
 * need a Cloud Function — see adminAuthService.js's sibling client
 * helper — but the WRITE, a manual verifiedCampus override for edge
 * cases outside the normal queue, does).
 * =====================================================================
 */
exports.adminSetUserVerification = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, uid, verified } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!uid || typeof verified !== 'boolean') {
    throw new HttpsError('invalid-argument', 'Missing uid or verified flag.')
  }

  try {
    const userRef = db().collection('users').doc(uid)
    const snap = await userRef.get()
    if (!snap.exists) throw new HttpsError('not-found', 'This user no longer exists.')
    // Phase 4A (WS4, decision D4): verifying records the profile's college as
    // the verified one; resetting clears it, which is how an Admin lets a
    // student who really moved change college (firestore.rules freezes it
    // while verified) and then re-verify.
    await userRef.update(
      verified
        ? { verifiedCampus: true, verifiedCollegeId: snap.data().collegeId || null }
        : { verifiedCampus: false, verifiedCollegeId: FieldValue.delete() }
    )

    if (verified) {
      await applyVerifiedCampusReputationBonus(uid)
    }

    // Bug 1 fix (prospective half): this is a second, independent path
    // to verifiedCampus besides adminReviewVerificationRequest, and it
    // used to have no idea a verificationRequests document could even
    // exist. Verifying someone here without also closing out their
    // pending request left it stuck at status: 'pending' forever, so it
    // kept reappearing in the Photo Verification queue even though the
    // user was already verified. Only runs on the verify direction —
    // revoking (verified === false) doesn't reopen or touch a request,
    // that's a separate concern from an existing submission.
    if (verified) {
      // Single-field equality query (uid only, no second .where()) —
      // deliberately avoids needing a new uid+status composite index;
      // a single user has at most a couple of these documents, so
      // filtering 'pending' in memory is cheap and doesn't add another
      // index this deploy would depend on.
      const requestsSnap = await db().collection('verificationRequests').where('uid', '==', uid).get()
      const pendingDocs = requestsSnap.docs.filter((d) => d.data().status === 'pending')
      if (pendingDocs.length > 0) {
        const batch = db().batch()
        pendingDocs.forEach((d) => {
          batch.update(d.ref, {
            status: 'approved',
            reviewedAt: FieldValue.serverTimestamp(),
            reviewedByAdminSession: true,
            autoResolvedReason: 'verified_via_user_search'
          })
        })
        await batch.commit()
      }
    }

    await logAdminAction({
      adminUid: session.createdByUid,
      action: verified ? 'user_verified_manual' : 'user_unverified_manual',
      targetType: 'user',
      targetId: uid,
      targetUid: uid
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminSetUserVerification] unexpected error', { uid, message: err?.message })
    throw new HttpsError('internal', 'Could not update this user. Please try again.')
  }
})

/**
 * =====================================================================
 * MODERATION — the richer action set ModerationDashboardPage.jsx/
 * moderationService.js already modeled (content_removed/restricted/
 * suspended, not just resolve/dismiss), brought into the new
 * session-token-gated panel. Reads the SAME reports/{reportId} queue
 * adminListReports already serves — this is not a second report
 * system, just a richer action available on the same data.
 * =====================================================================
 */
exports.adminModerateContent = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, reportId, moderationAction, targetType, targetId, targetOwnerUid, parentPostId, communityImages } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  const VALID_ACTIONS = ['resolved', 'dismissed', 'content_removed', 'restricted', 'suspended']
  // Community / Club report: which images "content_removed" takes down
  // (default: the cover only; the reviewed profile picture only on request).
  const imageFields = Array.isArray(communityImages) ? communityImages.filter((f) => f === 'coverImage' || f === 'icon') : ['coverImage']
  if (targetType === 'community' && moderationAction === 'content_removed' && !imageFields.length) {
    throw new HttpsError('invalid-argument', 'Choose which image to remove.')
  }
  if (!reportId || !VALID_ACTIONS.includes(moderationAction)) {
    throw new HttpsError('invalid-argument', 'Missing reportId or invalid action.')
  }

  try {
    const reportRef = db().collection('reports').doc(reportId)
    const reportSnap = await reportRef.get()
    if (!reportSnap.exists) throw new HttpsError('not-found', 'This report no longer exists.')
    if (reportSnap.data().status !== 'pending') {
      throw new HttpsError('failed-precondition', `This report was already ${reportSnap.data().status}.`)
    }

    let evidenceCaseId = null
    if (moderationAction === 'content_removed') {
      // Evidence FIRST (private copy, 180 days); if that fails, the content
      // is NOT removed and the admin sees an error to retry.
      if (['post', 'comment', 'story', 'community'].includes(targetType) && targetId) {
        try {
          const res = await contentModeration().removeReportedContent({ targetType, targetId, parentPostId: parentPostId || null, reportId, adminUid: session.createdByUid, communityImages: targetType === 'community' ? imageFields : null })
          evidenceCaseId = res && res.caseId
        } catch (err) {
          console.error('[adminModerateContent] evidence capture failed; content not removed', { reportId, message: err?.message })
          throw new HttpsError('unavailable', 'Could not preserve evidence, so nothing was removed. Please try again.')
        }
      }
      // Any other targetType: the report is still resolved below, but
      // no content deletion is attempted — a real, stated limitation
      // (matching ModerationDashboardPage.jsx's own comment on the
      // comment/parentPostId gap) rather than a silent no-op presented
      // as success.
    }

    if ((moderationAction === 'restricted' || moderationAction === 'suspended') && targetOwnerUid) {
      await db().collection('users').doc(targetOwnerUid).update({ moderationStatus: moderationAction })
      await applyModerationReputationPenalty(targetOwnerUid, moderationAction)
    }

    await reportRef.update({
      status: 'resolved',
      reviewedAt: FieldValue.serverTimestamp(),
      moderationAction,
      reviewedByAdminSession: true,
      ...(evidenceCaseId ? { evidenceCaseId } : {})
    })

    await logAdminAction({
      adminUid: session.createdByUid,
      action: moderationAction,
      targetType: targetType || 'report',
      targetId: targetId || reportId,
      targetUid: targetOwnerUid || null,
      reason: `report:${reportId}`
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminModerateContent] unexpected error', { reportId, message: err?.message })
    throw new HttpsError('internal', 'Could not complete this action. Please try again.')
  }
})

/**
 * =====================================================================
 * LOST & FOUND — lostFound/{itemId}. "Remove" sets status: 'removed',
 * a new status value alongside the existing 'active'/'resolved' — the
 * user-facing getLostFoundItems() query always filters by an exact
 * status ('active' or 'resolved'), so a 'removed' item is automatically
 * excluded from both without any change to that read path at all.
 * Reversible via "restore", matching the brief's stated preference for
 * status-based over destructive moderation.
 * =====================================================================
 */
exports.adminListLostFound = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, status, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  const limitCount = Math.min(Math.max(Number(pageSize) || 30, 1), 100)

  try {
    const snap = await db()
      .collection('lostFound')
      .where('status', '==', status || 'active')
      .orderBy('createdAt', 'desc')
      .limit(limitCount)
      .get()
    return { items: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }
  } catch (err) {
    console.error('[adminListLostFound] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not load Lost & Found listings. Please try again.')
  }
})

exports.adminModerateLostFoundItem = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, itemId, action } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!itemId || !['remove', 'restore'].includes(action)) {
    throw new HttpsError('invalid-argument', 'Missing itemId or invalid action.')
  }

  try {
    const ref = db().collection('lostFound').doc(itemId)
    const snap = await ref.get()
    if (!snap.exists) throw new HttpsError('not-found', 'This listing no longer exists.')

    // Remove = preserve evidence, status 'removed' (only the owner can still
    // see it and can't undo it), public photo deleted. Restore brings the
    // photo back. See contentModeration.js.
    try {
      if (action === 'remove') await contentModeration().removeLostFound(itemId, { adminUid: session.createdByUid })
      else await contentModeration().restoreLostFound(itemId)
    } catch (err) {
      console.error('[adminModerateLostFoundItem] failed; item unchanged', { itemId, message: err?.message })
      throw new HttpsError('unavailable', 'Could not update this listing safely. Nothing was changed. Please try again.')
    }
    await ref.update({ updatedAt: FieldValue.serverTimestamp() })

    await logAdminAction({
      adminUid: session.createdByUid,
      action: action === 'remove' ? 'lostfound_removed' : 'lostfound_restored',
      targetType: 'lostFoundItem',
      targetId: itemId,
      targetUid: snap.data().createdBy || null
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminModerateLostFoundItem] unexpected error', { itemId, message: err?.message })
    throw new HttpsError('internal', 'Could not update this listing. Please try again.')
  }
})

/**
 * =====================================================================
 * MARKETPLACE — products/{productId}. Adds a real `hidden` boolean
 * (default false, additive — every existing product document without
 * this field is treated as not-hidden by marketplaceService.js's own
 * mapProductDoc default). Reversible via "unhide", same reasoning as
 * Lost & Found above.
 * =====================================================================
 */
exports.adminListMarketplaceProducts = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  const limitCount = Math.min(Math.max(Number(pageSize) || 30, 1), 100)

  try {
    // Hidden listings live in server-only hiddenProducts (see
    // contentModeration.js); include them so admins can unhide.
    const [snap, hiddenSnap] = await Promise.all([
      db().collection('products').orderBy('createdAt', 'desc').limit(limitCount).get(),
      db().collection('hiddenProducts').limit(limitCount).get()
    ])
    const hidden = hiddenSnap.docs.map((d) => {
      const { evidenceImagePath, originalImagePath, ...rest } = d.data()
      return { id: d.id, ...rest, imageUrl: '', hidden: true }
    })
    return { products: [...snap.docs.map((d) => ({ id: d.id, ...d.data() })), ...hidden] }
  } catch (err) {
    console.error('[adminListMarketplaceProducts] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not load marketplace listings. Please try again.')
  }
})

exports.adminModerateProduct = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, productId, action } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!productId || !['hide', 'unhide'].includes(action)) {
    throw new HttpsError('invalid-argument', 'Missing productId or invalid action.')
  }

  try {
    // Hide = preserve evidence, then MOVE the listing to server-only
    // hiddenProducts (unreadable by clients) and delete its public photo.
    // Unhide = restore listing + photo. See contentModeration.js.
    let result
    try {
      result = action === 'hide'
        ? await contentModeration().hideProduct(productId, { adminUid: session.createdByUid })
        : await contentModeration().unhideProduct(productId, { adminUid: session.createdByUid })
    } catch (err) {
      console.error('[adminModerateProduct] failed; listing unchanged', { productId, message: err?.message })
      throw new HttpsError('unavailable', 'Could not update this listing safely. Nothing was changed. Please try again.')
    }
    if (!result) throw new HttpsError('not-found', 'This listing no longer exists.')
    const owner = await db().collection(action === 'hide' ? 'hiddenProducts' : 'products').doc(productId).get()

    await logAdminAction({
      adminUid: session.createdByUid,
      action: action === 'hide' ? 'product_hidden' : 'product_unhidden',
      targetType: 'product',
      targetId: productId,
      targetUid: (owner.exists && owner.data().sellerId) || null,
      reason: result.caseId ? `evidence:${result.caseId}` : undefined
    })
    // Marketplace: tell the seller their listing was removed (not on restore).
    if (action === 'hide' && owner.exists && owner.data().sellerId) {
      await notificationEngine().notify({ recipientUid: owner.data().sellerId, type: 'listing_removed', data: { productId, productName: String(owner.data().name || '').slice(0, 80), title: 'removed by Campinity moderators' }, display: { name: 'Campinity Marketplace' }, idempotencyKey: `listing_removed:${productId}:admin:${Date.now()}` }).catch((err) => console.warn('[adminModerateProduct] seller notification failed', { productId, message: err?.message }))
    }
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminModerateProduct] unexpected error', { productId, message: err?.message })
    throw new HttpsError('internal', 'Could not update this listing. Please try again.')
  }
})

/**
 * =====================================================================
 * CAMPUS MARKETPLACE — brand verification, seller status and listing
 * screening (functions/functions/marketplace/). Admin callables use the
 * existing device-bound Admin session (requireValidAdminSession) and the
 * existing audit log (logAdminAction); nothing about Admin authorization
 * changes. No payments of any kind.
 * =====================================================================
 */
let _marketplace = null
function marketplace() {
  if (!_marketplace) {
    const { makeMarketplace } = require('./marketplace/marketplace.js')
    _marketplace = makeMarketplace({
      db: db(),
      FieldValue,
      bucket: bucket(),
      engine: notificationEngine(),
      hideProduct: (productId, opts) => contentModeration().hideProduct(productId, opts),
      log: (msg, extra) => console.warn(`[marketplace] ${msg}`, extra || {})
    })
  }
  return _marketplace
}
function marketplaceFail(name, err) {
  if (err instanceof HttpsError) throw err
  if (err && err.marketplaceCode) throw new HttpsError(err.marketplaceCode, err.message)
  console.error(`[${name}] unexpected error`, { message: err?.message })
  throw new HttpsError('internal', 'Something went wrong. Please try again.')
}

exports.adminListBrandApplications = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, status, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  try {
    return { applications: await marketplace().listBrandApplications({ status: typeof status === 'string' ? status : 'submitted', limit: pageSize }) }
  } catch (err) {
    marketplaceFail('adminListBrandApplications', err)
  }
})

exports.adminGetBrandApplication = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, uid } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'Missing application.')
  try {
    return await marketplace().getBrandApplication(uid)
  } catch (err) {
    marketplaceFail('adminGetBrandApplication', err)
  }
})

exports.adminGetBrandEvidence = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, uid, index } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!uid || typeof uid !== 'string' || !Number.isInteger(index)) throw new HttpsError('invalid-argument', 'Missing document.')
  try {
    const docFile = await marketplace().getBrandEvidence(uid, index)
    // Private business documents: every view is on the record.
    await logAdminAction({ adminUid: session.createdByUid, action: 'brand_evidence_viewed', targetType: 'brandApplication', targetId: uid, targetUid: uid, reason: `document:${index}` })
    return docFile
  } catch (err) {
    marketplaceFail('adminGetBrandEvidence', err)
  }
})

exports.adminReviewBrandApplication = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, uid, decision, reason } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'Missing application.')
  try {
    const result = await marketplace().reviewBrandApplication({ uid, decision, reason, adminUid: session.createdByUid })
    await logAdminAction({ adminUid: session.createdByUid, action: `brand_application_${result.status}`, targetType: 'brandApplication', targetId: uid, targetUid: uid, reason: typeof reason === 'string' ? reason.trim().slice(0, 200) : undefined })
    return result
  } catch (err) {
    marketplaceFail('adminReviewBrandApplication', err)
  }
})

exports.adminSetBrandStatus = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, uid, status, reason } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'Missing brand.')
  try {
    const result = await marketplace().setBrandStatus({ uid, status, reason, adminUid: session.createdByUid })
    await logAdminAction({ adminUid: session.createdByUid, action: status === 'active' ? 'brand_restored' : 'brand_suspended', targetType: 'brand', targetId: uid, targetUid: uid, reason: typeof reason === 'string' ? reason.trim().slice(0, 200) : undefined })
    return result
  } catch (err) {
    marketplaceFail('adminSetBrandStatus', err)
  }
})

exports.adminSetSellerStatus = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, uid, status, reason } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!uid || typeof uid !== 'string') throw new HttpsError('invalid-argument', 'Missing seller.')
  try {
    const result = await marketplace().setSellerStatus({ uid, status, reason, adminUid: session.createdByUid })
    await logAdminAction({ adminUid: session.createdByUid, action: status === 'active' ? 'seller_restored' : 'seller_suspended', targetType: 'seller', targetId: uid, targetUid: uid, reason: typeof reason === 'string' ? reason.trim().slice(0, 200) : undefined })
    return result
  } catch (err) {
    marketplaceFail('adminSetSellerStatus', err)
  }
})

exports.adminListMarketplaceSellers = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, kind, status, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  try {
    return { sellers: await marketplace().listSellers({ kind: kind === 'students' ? 'students' : 'brands', status, limit: pageSize }) }
  } catch (err) {
    marketplaceFail('adminListMarketplaceSellers', err)
  }
})

// Prohibited-items screening + server-computed fields on every listing write.
exports.onMarketplaceListingWritten = onDocumentWritten({ document: 'products/{productId}', region: 'us-central1', retry: true }, async (event) => {
  const snap = (x) => (x && x.exists ? x.data() : null)
  return marketplace().onListingWritten({ before: snap(event.data && event.data.before), after: snap(event.data && event.data.after), params: event.params })
})

// products.saveCount from users' private saves (savedItems/{uid}/items/product_{id}).
exports.onMarketplaceSaveWritten = onDocumentWritten({ document: 'savedItems/{uid}/items/{itemId}', region: 'us-central1', retry: true }, async (event) => {
  const snap = (x) => (x && x.exists ? x.data() : null)
  return marketplace().onSavedItemWritten({ before: snap(event.data && event.data.before), after: snap(event.data && event.data.after), params: event.params })
})

// "Brand application received" for the applicant.
exports.notifyOnBrandApplication = onDocumentWritten({ document: 'brandApplications/{uid}', region: 'us-central1', retry: true }, async (event) => {
  const snap = (x) => (x && x.exists ? x.data() : null)
  const change = { before: snap(event.data && event.data.before), after: snap(event.data && event.data.after), params: event.params }
  await marketplace().onBrandApplicationWritten(change)
  // Admin push (pre-deployment feature 1): a newly submitted application needs review.
  await adminPush().onBrandApplicationWritten(change)
})

// ---------------------------------------------------------------------
// Admin push notifications (adminPush.js). Tokens are registered only through
// a device-bound admin session; pushes are composed server-side with fixed,
// non-identifying text and an opaque item id. No real FCM sends under the
// emulator (dry-run, recorded on adminPushEvents/{eventId}).
// ---------------------------------------------------------------------
let adminPushInstance = null
function adminPush() {
  if (!adminPushInstance) {
    const { makeAdminPush } = require('./adminPush.js')
    const { Timestamp } = require('firebase-admin/firestore')
    adminPushInstance = makeAdminPush({
      db,
      messaging: process.env.FUNCTIONS_EMULATOR === 'true' ? null : admin.messaging(),
      FieldValue: require('firebase-admin/firestore').FieldValue,
      Timestamp,
      log: (m, d) => console.log('[adminPush]', m, d)
    })
  }
  return adminPushInstance
}
const ADMIN_PUSH_OPTS = { region: 'us-central1', retry: true }
const pushCreated = (method) => async (event) => {
  const after = event.data && event.data.exists !== false && typeof event.data.data === 'function' ? event.data.data() : null
  return adminPush()[method]({ after, params: event.params })
}
exports.adminPushOnPhotoSubmission = onDocumentCreated({ ...ADMIN_PUSH_OPTS, document: 'profilePhotoSubmissions/{submissionId}' }, pushCreated('onPhotoSubmissionCreated'))
exports.adminPushOnReport = onDocumentCreated({ ...ADMIN_PUSH_OPTS, document: 'reports/{reportId}' }, pushCreated('onReportCreated'))
exports.adminPushOnVerificationRequest = onDocumentCreated({ ...ADMIN_PUSH_OPTS, document: 'verificationRequests/{requestId}' }, pushCreated('onVerificationRequestCreated'))
exports.adminPushOnCollegeRequest = onDocumentCreated({ ...ADMIN_PUSH_OPTS, document: 'collegeRequests/{requestId}' }, pushCreated('onCollegeRequestCreated'))
exports.adminPushOnAchievement = onDocumentCreated({ ...ADMIN_PUSH_OPTS, document: 'users/{uid}/achievementSubmissions/{submissionId}' }, pushCreated('onAchievementCreated'))

const callAdminPush = (fn) => async (request) => {
  try {
    return await fn(request)
  } catch (err) {
    if (err instanceof HttpsError) throw err
    const code = ['invalid-argument', 'permission-denied', 'failed-precondition'].includes(err && err.code) ? err.code : 'internal'
    throw new HttpsError(code, code === 'internal' ? 'Could not update push registration.' : err.message)
  }
}
// Registers THIS enrolled admin device's FCM token (session + device proof required).
exports.adminRegisterPushDevice = onAdminCall({ region: 'us-central1' }, callAdminPush(async (request) => {
  const { sessionToken, fcmToken, platform } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  return adminPush().registerDevice(session, { fcmToken, platform })
}))
// Stops pushes to THIS device (admin app signs out of Firebase).
exports.adminUnregisterPushDevice = onAdminCall({ region: 'us-central1' }, callAdminPush(async (request) => {
  const session = await requireValidAdminSession((request.data || {}).sessionToken, request)
  return adminPush().unregisterDevice(session, 'signed-out')
}))

// Push-token ownership (Phase 3, account isolation): when an account registers
// a phone's FCM token, any OTHER account's enabled record with the same token is
// disabled, so a phone never receives a previous account's notifications.
// Needs the devices.fcmToken collection-group index (firestore.indexes.json).
let deviceOwnershipInstance = null
exports.onDeviceTokenWritten = onDocumentWritten({ document: 'users/{uid}/devices/{deviceId}', region: 'us-central1', retry: true }, async (event) => {
  if (!deviceOwnershipInstance) {
    const { makeDeviceOwnership } = require('./deviceOwnership.js')
    deviceOwnershipInstance = makeDeviceOwnership({ db: db(), FieldValue: require('firebase-admin/firestore').FieldValue, log: (m, d) => console.warn('[deviceOwnership]', m, d) })
  }
  const snap = (x) => (x && x.exists ? x.data() : null)
  return deviceOwnershipInstance.onDeviceWritten({ before: snap(event.data && event.data.before), after: snap(event.data && event.data.after), params: event.params })
})

// ---------------------------------------------------------------------
// Server-authoritative gamification (Phase 4A, gamification.js): XP, levels,
// streaks, badges and counters from real events only — idempotent per event.
// ---------------------------------------------------------------------
let gamificationTriggersInstance = null
function gamificationTriggers() {
  if (!gamificationTriggersInstance) {
    const { makeGamification, makeGamificationTriggers } = require('./gamification.js')
    const FV = require('firebase-admin/firestore').FieldValue
    const gamification = makeGamification({ db: db(), FieldValue: FV, log: (m, d) => console.warn('[gamification]', m, d) })
    gamificationTriggersInstance = makeGamificationTriggers({ db: db(), FieldValue: FV, gamification })
  }
  return gamificationTriggersInstance
}
const GAMIFY_OPTS = { region: 'us-central1', retry: true }
const gSnap = (x) => (x && x.exists ? x.data() : null)
const gWritten = (handler) => (event) => gamificationTriggers()[handler]({ before: gSnap(event.data && event.data.before), after: gSnap(event.data && event.data.after), params: event.params })
const gCreated = (handler) => (event) => gamificationTriggers()[handler]({ data: gSnap(event.data), params: event.params })
exports.gamifyOnPostWritten = onDocumentWritten({ ...GAMIFY_OPTS, document: 'posts/{postId}' }, gWritten('onPostWritten'))
exports.gamifyOnCommentWritten = onDocumentWritten({ ...GAMIFY_OPTS, document: 'posts/{postId}/comments/{commentId}' }, gWritten('onCommentWritten'))
exports.gamifyOnFollowWritten = onDocumentWritten({ ...GAMIFY_OPTS, document: 'follows/{followId}' }, gWritten('onFollowWritten'))
exports.gamifyOnMemberWritten = onDocumentWritten({ ...GAMIFY_OPTS, document: 'communityMembers/{memberId}' }, gWritten('onMemberWritten'))
exports.gamifyOnStoryCreated = onDocumentCreated({ ...GAMIFY_OPTS, document: 'stories/{storyId}' }, gCreated('onStoryCreated'))
exports.gamifyOnSaveCreated = onDocumentCreated({ ...GAMIFY_OPTS, document: 'users/{uid}/savedPosts/{postId}' }, gCreated('onSaveCreated'))
exports.gamifyOnMessageCreated = onDocumentCreated({ ...GAMIFY_OPTS, document: 'chats/{chatId}/messages/{messageId}' }, gCreated('onMessageCreated'))
exports.gamifyOnLostFoundWritten = onDocumentWritten({ ...GAMIFY_OPTS, document: 'lostFound/{itemId}' }, gWritten('onLostFoundWritten'))
exports.gamifyOnUserWritten = onDocumentWritten({ ...GAMIFY_OPTS, document: 'users/{uid}' }, gWritten('onUserWritten'))

/**
 * =====================================================================
 * USER MODERATION STATUS — users/{uid}.moderationStatus, the same field
 * adminModerateContent already writes when a report leads to "restrict"/
 * "suspend." This is the same action reachable directly from a user
 * search result (AdminUserVerificationPage.jsx) instead of only via an
 * existing report — same field, same allowed values, no new schema.
 * =====================================================================
 */
exports.adminSetUserModerationStatus = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, uid, status } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  const VALID_STATUSES = ['active', 'restricted', 'suspended']
  if (!uid || !VALID_STATUSES.includes(status)) {
    throw new HttpsError('invalid-argument', 'Missing uid or invalid status.')
  }

  try {
    const userRef = db().collection('users').doc(uid)
    const snap = await userRef.get()
    if (!snap.exists) throw new HttpsError('not-found', 'This user no longer exists.')
    // 'active' clears the flag entirely rather than storing a value that
    // would otherwise need every reader to special-case as "not really
    // restricted" — matches how verifiedCampus/hidden fields elsewhere
    // in this admin panel use absence-of-field as the "normal" state.
    await userRef.update({
      moderationStatus: status === 'active' ? FieldValue.delete() : status
    })

    if (status === 'restricted' || status === 'suspended') {
      await applyModerationReputationPenalty(uid, status)
    }

    await logAdminAction({
      adminUid: session.createdByUid,
      action: status === 'active' ? 'user_restored' : status === 'suspended' ? 'suspended' : 'restricted',
      targetType: 'user',
      targetId: uid,
      targetUid: uid
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminSetUserModerationStatus] unexpected error', { uid, message: err?.message })
    throw new HttpsError('internal', 'Could not update this user. Please try again.')
  }
})

/**
 * =====================================================================
 * COMMUNITIES — communities/{id} + communityMembers/{communityId_uid} +
 * communityBans/{communityId_uid}, the exact same collections/schema
 * communityService.js's client-side createCommunity/joinCommunity/
 * removeMember/banMember already use (confirmed by reading that file
 * directly). Community owners/admins already have remove/ban through
 * the app itself, gated by firestore.rules checking their real
 * community role — a platform admin using only the password session has
 * no such role, so these mirror that exact transaction logic via the
 * Admin SDK instead of duplicating a second moderation model.
 * =====================================================================
 */
exports.adminListCommunities = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  const limitCount = Math.min(Math.max(Number(pageSize) || 30, 1), 100)

  try {
    const snap = await db().collection('communities').orderBy('createdAt', 'desc').limit(limitCount).get()
    return { communities: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }
  } catch (err) {
    console.error('[adminListCommunities] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not load communities. Please try again.')
  }
})

/** Members of one community, newest first, enriched with displayName/username the same way adminListVerificationRequests enriches its queue. */
exports.adminListCommunityMembers = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, communityId, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  if (!communityId) throw new HttpsError('invalid-argument', 'Missing communityId.')
  const limitCount = Math.min(Math.max(Number(pageSize) || 50, 1), 200)

  try {
    const snap = await db()
      .collection('communityMembers')
      .where('communityId', '==', communityId)
      .orderBy('joinedAt', 'desc')
      .limit(limitCount)
      .get()

    const members = await Promise.all(
      snap.docs.map(async (d) => {
        const data = d.data()
        const userSnap = await db().collection('users').doc(data.uid).get().catch(() => null)
        const userData = userSnap && userSnap.exists ? userSnap.data() : null
        return {
          uid: data.uid,
          role: data.role || 'member',
          joinedAt: data.joinedAt,
          displayName: userData?.displayName || userData?.fullName || 'Unknown user',
          username: userData?.username || ''
        }
      })
    )
    return { members }
  } catch (err) {
    console.error('[adminListCommunityMembers] unexpected error', { communityId, message: err?.message })
    throw new HttpsError('internal', 'Could not load members. Please try again.')
  }
})

exports.adminModerateCommunityMember = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, communityId, targetUid, action } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  const VALID_ACTIONS = ['remove', 'ban', 'unban']
  if (!communityId || !targetUid || !VALID_ACTIONS.includes(action)) {
    throw new HttpsError('invalid-argument', 'Missing communityId/targetUid or invalid action.')
  }

  const memberRef = db().collection('communityMembers').doc(`${communityId}_${targetUid}`)
  const banRef = db().collection('communityBans').doc(`${communityId}_${targetUid}`)
  const communityRef = db().collection('communities').doc(communityId)

  try {
    if (action === 'unban') {
      await banRef.delete().catch(() => {})
    } else {
      // 'remove' and 'ban' both start with the same membership cleanup —
      // ban additionally writes the communityBans record removeMember
      // never does, exactly mirroring communityService.js's own
      // removeMember vs banMember distinction.
      await db().runTransaction(async (tx) => {
        const communitySnap = await tx.get(communityRef)
        if (!communitySnap.exists) throw new HttpsError('not-found', 'This community no longer exists.')
        const community = communitySnap.data()
        if (community.ownerId === targetUid) {
          throw new HttpsError('failed-precondition', 'The owner cannot be removed or banned — transfer ownership first.')
        }

        const memberSnap = await tx.get(memberRef)
        if (memberSnap.exists) {
          tx.delete(memberRef)
          tx.update(communityRef, { membersCount: FieldValue.increment(-1) })
          const admins = community.admins || []
          const moderators = community.moderators || []
          if (admins.includes(targetUid)) tx.update(communityRef, { admins: FieldValue.arrayRemove(targetUid) })
          if (moderators.includes(targetUid)) tx.update(communityRef, { moderators: FieldValue.arrayRemove(targetUid) })
        }

        if (action === 'ban') {
          tx.set(banRef, {
            communityId,
            uid: targetUid,
            bannedBy: session.createdByUid,
            bannedAt: FieldValue.serverTimestamp()
          })
        }
      })
    }

    await logAdminAction({
      adminUid: session.createdByUid,
      action: action === 'remove' ? 'community_member_removed' : action === 'ban' ? 'community_member_banned' : 'community_member_unbanned',
      targetType: 'communityMember',
      targetId: communityId,
      targetUid
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminModerateCommunityMember] unexpected error', { communityId, targetUid, message: err?.message })
    throw new HttpsError('internal', 'Could not complete this action. Please try again.')
  }
})

/**
 * =====================================================================
 * NOTIFICATIONS — a real admin broadcast, using the EXACT
 * notifications/{notificationId} schema and 'announcement' type
 * createCommunityAnnouncementNotifications (notificationService.js)
 * already established (same field shape, same 450-per-batch fan-out) —
 * not a second notification system. Rendered by the app's existing
 * notificationText.js 'announcement' case with zero new client code:
 * communityName: 'Campinity' reads as "Campinity posted an update."
 * capped at 5000 recipients for an all-users send — a real, stated
 * bound, not silently unlimited.
 * =====================================================================
 */
/**
 * Phase 2 campus-announcements pass: this function already was a real
 * admin-only broadcast (notification-only). Extended, not duplicated:
 * - optional `collegeId` scopes the recipient list to one college
 *   instead of every user on the platform — the actual "campus-wide"
 *   half of "Campus Announcements."
 * - optional `title`/`pinned`/`priority`/`expiresAt` are new, and a
 *   broadcast (never a single targetUsername — that stays a private
 *   notification, not a public notice) now ALSO persists a real
 *   announcements/{id} document, so students can see it as a standing
 *   "Campus Notice" even after the notification itself is read/missed,
 *   not just a one-shot toast. No second notification system — the
 *   per-user fan-out below is byte-for-byte the same batched write this
 *   function already did.
 */
exports.adminSendNotification = onAdminCall({ region: 'us-central1', timeoutSeconds: 540 }, async (request) => {
  const { sessionToken, message, targetUsername, collegeId, title, pinned, priority, expiresAt } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  const trimmed = (message || '').trim()
  if (!trimmed) throw new HttpsError('invalid-argument', 'Message is required.')
  if (trimmed.length > 280) throw new HttpsError('invalid-argument', 'Message must be 280 characters or fewer.')
  const isBroadcast = !targetUsername || !targetUsername.trim()
  const VALID_PRIORITIES = ['normal', 'important', 'urgent']
  const normalizedPriority = VALID_PRIORITIES.includes(priority) ? priority : 'normal'

  try {
    let recipientUids = []
    if (!isBroadcast) {
      const userSnap = await db().collection('users').where('username', '==', targetUsername.trim()).limit(1).get()
      if (userSnap.empty) throw new HttpsError('not-found', 'No user found with that username.')
      recipientUids = [userSnap.docs[0].id]
    } else {
      const MAX_RECIPIENTS = 5000
      let usersQuery = db().collection('users').limit(MAX_RECIPIENTS)
      if (collegeId && collegeId.trim()) usersQuery = db().collection('users').where('collegeId', '==', collegeId.trim()).limit(MAX_RECIPIENTS)
      const usersSnap = await usersQuery.get()
      recipientUids = usersSnap.docs.map((d) => d.id)
    }

    // Through the notification engine: feed entry + push, respecting each
    // recipient's "Campus" preference and quiet hours.
    await notificationEngine().notifyMany(
      recipientUids,
      { type: 'campus_announcement', data: { title: (title || '').trim().slice(0, 120) || 'Campinity', message: trimmed }, preview: trimmed },
      { concurrency: 25 }
    )

    let announcementId = null
    if (isBroadcast) {
      const expiresAtTimestamp = expiresAt ? Timestamp.fromMillis(Number(expiresAt)) : null
      const announcementRef = await db().collection('announcements').add({
        title: (title || '').trim().slice(0, 120) || null,
        body: trimmed,
        authorId: session.createdByUid,
        collegeId: collegeId && collegeId.trim() ? collegeId.trim() : null,
        pinned: Boolean(pinned),
        priority: normalizedPriority,
        visibility: 'public',
        expiresAt: expiresAtTimestamp,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      })
      announcementId = announcementRef.id
    }

    await logAdminAction({
      adminUid: session.createdByUid,
      action: 'notification_sent',
      targetType: targetUsername ? 'user' : 'all_users',
      targetId: announcementId,
      targetUid: targetUsername ? recipientUids[0] : null,
      reason: trimmed.slice(0, 100)
    })
    return { ok: true, recipientCount: recipientUids.length, announcementId }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminSendNotification] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not send this notification. Please try again.')
  }
})

/** Toggle pin on a campus announcement — same admin-session pattern as every other admin write here. */
exports.adminSetAnnouncementPinned = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, announcementId, pinned } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!announcementId) throw new HttpsError('invalid-argument', 'Missing announcementId.')

  try {
    const ref = db().collection('announcements').doc(announcementId)
    const snap = await ref.get()
    if (!snap.exists) throw new HttpsError('not-found', 'This announcement no longer exists.')
    await ref.update({ pinned: Boolean(pinned), updatedAt: FieldValue.serverTimestamp() })
    await logAdminAction({
      adminUid: session.createdByUid,
      action: pinned ? 'announcement_pinned' : 'announcement_unpinned',
      targetType: 'announcement',
      targetId: announcementId
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminSetAnnouncementPinned] unexpected error', { announcementId, message: err?.message })
    throw new HttpsError('internal', 'Could not update this announcement. Please try again.')
  }
})

/** Remove a campus announcement — the notifications already sent are unaffected, only the persisted "Campus Notice" record is deleted. */
exports.adminDeleteAnnouncement = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, announcementId } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!announcementId) throw new HttpsError('invalid-argument', 'Missing announcementId.')

  try {
    await db().collection('announcements').doc(announcementId).delete()
    await logAdminAction({
      adminUid: session.createdByUid,
      action: 'announcement_removed',
      targetType: 'announcement',
      targetId: announcementId
    })
    return { ok: true }
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[adminDeleteAnnouncement] unexpected error', { announcementId, message: err?.message })
    throw new HttpsError('internal', 'Could not remove this announcement. Please try again.')
  }
})

/** adminListAuditLog — read side of logAdminAction() above, the actual "Audit Log" admin section. */
exports.adminListAuditLog = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, pageSize, cursor } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  const limitCount = Math.min(Math.max(Number(pageSize) || 50, 1), 200)

  try {
    let q = db().collection('moderationActions').orderBy('createdAt', 'desc').limit(limitCount)
    if (typeof cursor === 'string' && cursor) {
      const after = await db().collection('moderationActions').doc(cursor).get()
      if (after.exists) q = q.startAfter(after)
    }
    const snap = await q.get()
    return {
      entries: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      nextCursor: snap.size === limitCount ? snap.docs[snap.docs.length - 1].id : null
    }
  } catch (err) {
    console.error('[adminListAuditLog] unexpected error', { message: err?.message })
    throw new HttpsError('internal', 'Could not load the audit log. Please try again.')
  }
})

/**
 * =====================================================================
 * CUSTOM EMAIL VERIFICATION — replaces Firebase's hosted
 * sendEmailVerification()/__/auth/action/oobCode flow with our own
 * cryptographically-random, SHA-256-hashed, single-use tokens stored
 * in emailVerificationTokens/{tokenHash} (locked to
 * `allow read, write: if false` in firestore.rules — Admin SDK only,
 * same pattern as adminSession/platformAdmins above). Firebase
 * Authentication itself is NOT replaced — accounts, sessions, Google
 * Sign-In and password reset are untouched; only how emailVerified
 * gets flipped to true changes.
 *
 * The raw token only ever exists in memory long enough to build the
 * verification URL and hand it to the mailer — it is never stored,
 * returned to the caller, or logged. Only its SHA-256 hash (which also
 * doubles as the Firestore document ID, so lookup is a direct get(),
 * no query needed) is persisted.
 *
 * Email sending itself goes through email/mailer.js -> resendProvider.js.
 * No email provider existed anywhere in this repo before this change
 * (confirmed by searching for Resend/SendGrid/Mailgun/Postmark/SMTP/
 * Nodemailer/Brevo/SES and every functions/env config). Resend was
 * chosen as the provider — see this feature's final report for setup
 * steps. createEmailVerification/resendEmailVerification declare
 * RESEND_API_KEY as a Secret Manager secret; it must be set via
 * `firebase functions:secrets:set RESEND_API_KEY` before deploying them.
 * Any send failure is surfaced as a clear 'unavailable' error rather
 * than silently pretending an email went out.
 * =====================================================================
 */

const EMAIL_VERIFICATION_TOKEN_BYTES = 32 // 32 bytes = 256 bits of entropy, well above the brief's 32-byte floor
const EMAIL_VERIFICATION_TOKEN_TTL_MS = 20 * 60 * 1000 // 20 minutes — within the requested 15-30 minute window
const EMAIL_VERIFICATION_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000
const EMAIL_VERIFICATION_RATE_LIMIT_MAX = 3 // matches the brief's suggested "max 3 per 15 minutes per user"
const EMAIL_VERIFICATION_STALE_CLAIM_MS = 2 * 60 * 1000 // see claimEmailVerificationToken below
const EMAIL_VERIFICATION_RESEND_COOLDOWN_MS = 60 * 1000 // minimum gap between two successful sends
// APP_BASE_URL is a plain (non-secret) env var, NOT Secret Manager — set
// it via functions/functions/.env.<projectId> if it should ever differ
// from this default in production. functions/functions/.env.local (used
// only by the emulator, never deployed) overrides it to localhost for
// local testing so production links can never point at localhost.
// Default is the actual deployed app (confirmed live, returns 200) —
// campinity.in does not currently resolve to anything and must not be
// used as the default until/unless it's a real custom domain for this
// app.
const APP_BASE_URL = process.env.APP_BASE_URL || 'https://campinity-app.vercel.app'

function emailVerificationTokens() {
  return db().collection('emailVerificationTokens')
}

// emailVerificationActiveTokens/{uid} — a single pointer doc per user to
// whichever token is currently their "live" one. Storing this instead of
// querying emailVerificationTokens by uid means invalidating a previous
// token is always a direct-by-ID get/update, never a compound Firestore
// query — sidesteps any question of whether such a query would need a
// manual composite index (Task 10).
function emailVerificationActiveTokenDoc(uid) {
  return db().collection('emailVerificationActiveTokens').doc(uid)
}

function emailVerificationRateLimitDoc(uid) {
  return db().collection('emailVerificationRateLimits').doc(uid)
}

function hashVerificationToken(rawToken) {
  const crypto = require('crypto')
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

/**
 * Server-side rate limit, independent of anything the client claims —
 * a fixed-window counter stored per-uid so this never needs a Firestore
 * range query (which would require a manual composite index) just to
 * count recent sends. Throws resource-exhausted once the window's
 * budget is used up; otherwise increments (or starts a fresh window).
 */
async function enforceEmailVerificationRateLimit(uid) {
  // Reserves one send from the budget (max 3 per 15 min, and at least 60 s
  // after the last successful send). Returns release(), which gives the
  // reservation back if the send then fails — a provider outage must never
  // burn the user's budget and hide the real error behind "too many".
  const rateRef = emailVerificationRateLimitDoc(uid)
  await db().runTransaction(async (transaction) => {
    const snap = await transaction.get(rateRef)
    const now = Date.now()
    const data = snap.exists ? snap.data() : null
    const lastSentMs = data?.lastSentAt ? data.lastSentAt.toMillis() : 0
    if (lastSentMs && now - lastSentMs < EMAIL_VERIFICATION_RESEND_COOLDOWN_MS) {
      const retryAfterSeconds = Math.ceil((EMAIL_VERIFICATION_RESEND_COOLDOWN_MS - (now - lastSentMs)) / 1000)
      throw new HttpsError('resource-exhausted', `Please wait ${retryAfterSeconds} seconds before requesting another email.`, { reason: 'cooldown', retryAfterSeconds })
    }

    const windowExpired = !data?.windowStart || now - data.windowStart.toMillis() > EMAIL_VERIFICATION_RATE_LIMIT_WINDOW_MS
    if (windowExpired) {
      transaction.set(rateRef, { windowStart: Timestamp.fromMillis(now), count: 1, lastSentAt: data?.lastSentAt || null })
      return
    }

    if (data.count >= EMAIL_VERIFICATION_RATE_LIMIT_MAX) {
      const retryAfterSeconds = Math.max(1, Math.ceil((data.windowStart.toMillis() + EMAIL_VERIFICATION_RATE_LIMIT_WINDOW_MS - now) / 1000))
      throw new HttpsError('resource-exhausted', 'Too many verification emails requested. Please wait a few minutes and try again.', { reason: 'rate-limited', retryAfterSeconds })
    }

    transaction.update(rateRef, { count: FieldValue.increment(1) })
  })
  return async function release() {
    await rateRef.update({ count: FieldValue.increment(-1) }).catch(() => {})
  }
}

/**
 * Generates a fresh token and sends the verification email BEFORE
 * touching Firestore at all. Only once the send has actually succeeded
 * does this persist the new token and invalidate the previous one for
 * this uid, in a single transaction. This ordering matters (Task 8): the
 * previous implementation invalidated the old token and wrote the new
 * one first, then sent the email — so a Resend failure left the user
 * with a freshly "active" token they were never actually sent, while
 * their previous (possibly still-valid) link had already been burned.
 * With this ordering, a send failure leaves any previous token exactly
 * as it was — nothing the user already has stops working.
 */
async function issueEmailVerificationToken(uid, email, recipientName = '') {
  const release = await enforceEmailVerificationRateLimit(uid)

  const crypto = require('crypto')
  const rawToken = crypto.randomBytes(EMAIL_VERIFICATION_TOKEN_BYTES).toString('hex')
  const tokenHash = hashVerificationToken(rawToken)
  const verifyUrl = `${APP_BASE_URL}/verify-email?token=${rawToken}`

  try {
    await sendVerificationEmail({
      to: email,
      verifyUrl,
      expiresInMinutes: Math.round(EMAIL_VERIFICATION_TOKEN_TTL_MS / 60000),
      recipientName: typeof recipientName === 'string' ? recipientName.trim().split(/\s+/)[0].slice(0, 40) : '',
      idempotencyKey: `verify-${tokenHash.slice(0, 40)}`
    })
  } catch (err) {
    await release()
    // Do not log verifyUrl/rawToken/address — only the failure itself. ResendError
    // carries Resend's error type + a redacted message, e.g.
    // "Resend request failed: 403 validation_error — The <domain> domain is not verified…"
    console.error('[issueEmailVerificationToken] send failed', { uid, message: err?.message, providerStatus: err?.status ?? null, providerType: err?.type ?? null })
    throw new HttpsError('unavailable', "We couldn't send the verification email right now. Please try again in a few minutes.", { reason: 'send-failed' })
  }

  const expiresAt = Timestamp.fromMillis(Date.now() + EMAIL_VERIFICATION_TOKEN_TTL_MS)
  const activeRef = emailVerificationActiveTokenDoc(uid)

  try {
    await db().runTransaction(async (transaction) => {
      const activeSnap = await transaction.get(activeRef)
      const previousTokenHash = activeSnap.exists ? activeSnap.data()?.tokenHash : null

      if (previousTokenHash && previousTokenHash !== tokenHash) {
        transaction.update(emailVerificationTokens().doc(previousTokenHash), {
          status: 'invalidated',
          invalidatedAt: FieldValue.serverTimestamp()
        })
      }

      transaction.set(emailVerificationTokens().doc(tokenHash), {
        uid,
        email,
        createdAt: FieldValue.serverTimestamp(),
        expiresAt,
        status: 'active'
      })
      transaction.set(activeRef, { tokenHash, expiresAt })
      // Successful send: start the resend cooldown.
      transaction.set(emailVerificationRateLimitDoc(uid), { lastSentAt: Timestamp.fromMillis(Date.now()) }, { merge: true })
    })
  } catch (err) {
    // The email is already out with a working link at this point — a
    // failure here just means we couldn't also invalidate the *previous*
    // link or update the pointer doc. Not ideal, but never worse than
    // before this pass, and never silently swallowed.
    console.error('[issueEmailVerificationToken] persist failed after send', { uid, message: err?.message })
    throw new HttpsError('internal', 'The verification email was sent, but something went wrong finishing setup. If the link in your email does not work, please resend.')
  }
  return {
    ok: true,
    expiresAtMs: expiresAt.toMillis(),
    expiresInMinutes: Math.round(EMAIL_VERIFICATION_TOKEN_TTL_MS / 60000),
    resendAvailableInSeconds: Math.round(EMAIL_VERIFICATION_RESEND_COOLDOWN_MS / 1000)
  }
}

/**
 * Atomically claims a token for verification: active -> claiming. Using
 * a three-state model (active / claiming / verified / invalidated)
 * instead of a plain used boolean (Task 9) means a transient failure in
 * the Admin Auth call that follows this (outside any Firestore
 * transaction) can never permanently strand a token as "used" without
 * the email ever actually being verified — see the caller below, which
 * rolls the status back to 'active' on any such failure. A stale
 * 'claiming' status (a previous attempt crashed between claiming and
 * finishing) is treated as retryable after EMAIL_VERIFICATION_STALE_CLAIM_MS;
 * a fresh 'claiming' status is treated the same as already-used, so two
 * concurrent requests for the same token still cannot both succeed.
 */
async function claimEmailVerificationToken(tokenRef) {
  return db().runTransaction(async (transaction) => {
    const snap = await transaction.get(tokenRef)
    if (!snap.exists) {
      throw new HttpsError('not-found', 'This verification link is invalid.', { reason: 'invalid' })
    }

    const data = snap.data()
    if (!data.expiresAt || data.expiresAt.toMillis() < Date.now()) {
      throw new HttpsError('failed-precondition', 'This verification link has expired.', { reason: 'expired' })
    }
    if (data.status === 'verified') {
      // Idempotent: this exact link already verified this account (a second
      // click, a refresh, or a mail scanner opening it first). Report success
      // again — the caller re-checks the account really is verified.
      return { uid: data.uid, email: data.email, alreadyVerified: true }
    }
    if (data.status === 'invalidated') {
      throw new HttpsError('failed-precondition', 'A newer verification email was sent. Please use the link in the most recent email.', { reason: 'superseded' })
    }
    if (data.status === 'claiming') {
      const claimAgeMs = data.claimedAt ? Date.now() - data.claimedAt.toMillis() : Infinity
      if (claimAgeMs < EMAIL_VERIFICATION_STALE_CLAIM_MS) {
        throw new HttpsError('failed-precondition', 'This verification link is already being processed. Please wait a moment and try again.', { reason: 'already-used' })
      }
      // Stale claim from a crashed/failed previous attempt — safe to retry.
    }

    transaction.update(tokenRef, { status: 'claiming', claimedAt: FieldValue.serverTimestamp() })
    return { uid: data.uid, email: data.email }
  })
}

/**
 * createEmailVerification — called once right after signup. UID and
 * email come only from the authenticated Firebase Auth context/Admin
 * SDK lookup, never from client-supplied data.
 *
 * Declares `secrets: ['RESEND_API_KEY']` (same pattern as
 * other secret-backed functions) so Secret Manager injects it as
 * process.env.RESEND_API_KEY at runtime. Without the declaration the
 * variable is never populated, even once the secret exists. Deploying
 * requires the secret to exist first:
 * `firebase functions:secrets:set RESEND_API_KEY`. If it is somehow
 * still missing at runtime, resendProvider.js throws its own clear
 * "not configured" error, surfaced to the client as 'unavailable'.
 */
exports.createEmailVerification = onCall({ region: 'us-central1', secrets: ['RESEND_API_KEY'] }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) {
    throw new HttpsError('unauthenticated', 'You need to be signed in.')
  }

  try {
    const userRecord = await admin.auth().getUser(uid)
    if (userRecord.emailVerified) {
      return { ok: true, alreadyVerified: true }
    }
    if (!userRecord.email) {
      throw new HttpsError('failed-precondition', 'This account has no email address to verify.')
    }

    return await issueEmailVerificationToken(uid, userRecord.email, userRecord.displayName || '')
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[createEmailVerification] unexpected error', { uid, message: err?.message, code: err?.code })
    throw new HttpsError('internal', 'Could not send the verification email. Please try again.')
  }
})

/**
 * resendEmailVerification — Phase 5. Same authenticated-only,
 * server-derived-email rules as createEmailVerification, plus the
 * shared rate limit inside issueEmailVerificationToken above. Declares
 * the same RESEND_API_KEY secret as createEmailVerification above.
 */
exports.resendEmailVerification = onCall({ region: 'us-central1', secrets: ['RESEND_API_KEY'] }, async (request) => {
  const uid = request.auth?.uid
  if (!uid) {
    throw new HttpsError('unauthenticated', 'You need to be signed in.')
  }

  try {
    const userRecord = await admin.auth().getUser(uid)
    if (userRecord.emailVerified) {
      return { ok: true, alreadyVerified: true }
    }
    if (!userRecord.email) {
      throw new HttpsError('failed-precondition', 'This account has no email address to verify.')
    }

    return await issueEmailVerificationToken(uid, userRecord.email, userRecord.displayName || '')
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[resendEmailVerification] unexpected error', { uid, message: err?.message, code: err?.code })
    throw new HttpsError('internal', 'Could not resend the verification email. Please try again.')
  }
})

/**
 * verifyEmailVerificationToken — Phase 3. Deliberately does NOT require
 * request.auth: the person clicking the emailed link may be on a
 * different browser/device than the one they signed up on (exactly why
 * Firebase's own oobCode links don't require an active session either).
 * The token itself, hashed and matched against Firestore, is the only
 * credential. claimEmailVerificationToken above atomically transitions
 * active -> claiming so two concurrent requests with the same token
 * cannot both succeed; emailVerified is only flipped via the Admin SDK
 * afterward, and the client can never set it directly (no firestore.rules
 * path lets a client touch emailVerified, and the Firebase Auth user
 * record itself is only ever writable server-side).
 *
 * If the Admin Auth call fails after a successful claim (Task 9), the
 * claim is rolled back to 'active' so the same token remains usable —
 * a transient Admin Auth failure must never permanently burn a token
 * the user never actually got verified with.
 */
exports.verifyEmailVerificationToken = onCall({ region: 'us-central1' }, async (request) => {
  const { token } = request.data || {}

  if (!token || typeof token !== 'string') {
    throw new HttpsError('invalid-argument', 'Missing verification token.', { reason: 'invalid' })
  }
  // A 32-byte token hex-encodes to 64 characters. Reject anything wildly
  // off that shape before it ever touches Firestore.
  if (token.length < 32 || token.length > 128 || !/^[a-f0-9]+$/i.test(token)) {
    throw new HttpsError('invalid-argument', 'This verification link is invalid.', { reason: 'invalid' })
  }

  const tokenHash = hashVerificationToken(token)
  const tokenRef = emailVerificationTokens().doc(tokenHash)

  let claim
  try {
    claim = await claimEmailVerificationToken(tokenRef)
  } catch (err) {
    if (err instanceof HttpsError) throw err
    console.error('[verifyEmailVerificationToken] claim failed', { message: err?.message, code: err?.code })
    throw new HttpsError('internal', 'Something went wrong. Please try again.', { reason: 'server-error' })
  }

  if (claim.alreadyVerified) {
    // Status 'verified' is only ever written AFTER updateUser succeeded, but
    // confirm against Auth anyway rather than trusting the token doc alone.
    const userRecord = await admin.auth().getUser(claim.uid).catch(() => null)
    if (userRecord && userRecord.emailVerified && (!claim.email || userRecord.email === claim.email)) {
      return { ok: true, alreadyVerified: true }
    }
    throw new HttpsError('failed-precondition', 'This verification link has already been used.', { reason: 'already-used' })
  }

  try {
    const userRecord = await admin.auth().getUser(claim.uid)
    // If the account's email changed since this token was issued, the
    // token is stale — do not verify an email it was never issued for.
    if (claim.email && userRecord.email && userRecord.email !== claim.email) {
      throw new HttpsError('failed-precondition', 'This verification link is no longer valid.', { reason: 'invalid' })
    }

    await admin.auth().updateUser(claim.uid, { emailVerified: true })
    await tokenRef.update({ status: 'verified', verifiedAt: FieldValue.serverTimestamp() })
    return { ok: true }
  } catch (err) {
    // Roll the claim back so a legitimate retry can still complete —
    // see this function's own doc comment and Task 9.
    await tokenRef.update({ status: 'active', claimedAt: FieldValue.delete() }).catch((rollbackErr) => {
      console.error('[verifyEmailVerificationToken] rollback failed', { uid: claim.uid, message: rollbackErr?.message })
    })

    if (err instanceof HttpsError) throw err
    console.error('[verifyEmailVerificationToken] finalize failed', { uid: claim.uid, message: err?.message, code: err?.code })
    if (err?.code === 'auth/user-not-found') {
      throw new HttpsError('not-found', 'This account no longer exists.', { reason: 'invalid' })
    }
    throw new HttpsError('internal', 'Something went wrong. Please try again.', { reason: 'server-error' })
  }
})

// =====================================================================
// NOTIFICATIONS ENGINE — server-authoritative feed + push
// =====================================================================
// Every in-app notification and push is created here, from triggers on
// the real data (a like is a change to posts/{id}.likedBy, a follow is a
// follows/{id} document...), never written by another user's app.
// Rules make users/{uid}/notifications read/mark-read/delete-only for the
// owner. See notifications/engine.js (blocks, preferences, quiet hours,
// grouping, idempotency, FCM channels) and notifications/triggers.js.
//
// Replaces the old sendPushForNotification / createCallPushNotification
// / createGroupCallPushNotifications triggers: deleting those three is
// part of the deploy (see RELEASE_CHECKLIST.md).
// =====================================================================
const CALL_ACTION_PATH = 'callAction'
function callActionUrl() {
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    const host = process.env.FUNCTIONS_EMULATOR_HOST || '127.0.0.1:5001'
    return `http://${host}/${PROJECT_ID}/us-central1/${CALL_ACTION_PATH}`
  }
  return `https://us-central1-${PROJECT_ID}.cloudfunctions.net/${CALL_ACTION_PATH}`
}
let _notificationEngine = null
function notificationEngine() {
  if (!_notificationEngine) {
    const { makeNotificationEngine } = require('./notifications/engine.js')
    _notificationEngine = makeNotificationEngine({
      db: db(),
      messaging: admin.messaging(),
      FieldValue: require('firebase-admin/firestore').FieldValue,
      callActionUrl: callActionUrl(),
      log: (msg, extra) => console.warn(`[notifications] ${msg}`, extra || {})
    })
  }
  return _notificationEngine
}
let _notificationTriggers = null
function notificationTriggers() {
  if (!_notificationTriggers) {
    const { makeNotificationTriggers } = require('./notifications/triggers.js')
    _notificationTriggers = makeNotificationTriggers({ db: db(), engine: notificationEngine(), log: (msg, extra) => console.warn(`[notifications] ${msg}`, extra || {}), onEnquiry: (args) => marketplace().recordEnquiry(args) })
  }
  return _notificationTriggers
}

// Events older than this are dropped rather than notifying about
// something that happened long ago (e.g. a retried backlog after an outage).
const NOTIFICATION_EVENT_MAX_AGE_MS = 30 * 60 * 1000
function notificationHandler(name, shape) {
  return async (event) => {
    const age = event.time ? Date.now() - Date.parse(event.time) : 0
    if (age > NOTIFICATION_EVENT_MAX_AGE_MS) {
      console.warn(`[notifications] ${name}: dropping stale event`, { ageMs: age })
      return
    }
    const snap = (s) => (s && s.exists ? s.data() : null)
    const payload = { params: event.params, eventId: event.id }
    if (shape === 'change') {
      payload.before = snap(event.data && event.data.before)
      payload.after = snap(event.data && event.data.after)
    } else {
      payload.data = snap(event.data)
    }
    try {
      await notificationTriggers()[name](payload)
    } catch (err) {
      console.error(`[notifications] ${name} failed`, { params: event.params, message: err && err.message })
      throw err // retried (retry: true); the engine is idempotent
    }
  }
}
const NOTIFY_OPTS = { region: 'us-central1', retry: true }

exports.notifyOnPostWrite = onDocumentWritten({ ...NOTIFY_OPTS, document: 'posts/{postId}' }, notificationHandler('onPostWritten', 'change'))
exports.notifyOnCommentWrite = onDocumentWritten({ ...NOTIFY_OPTS, document: 'posts/{postId}/comments/{commentId}' }, notificationHandler('onCommentWritten', 'change'))
exports.notifyOnFollow = onDocumentCreated({ ...NOTIFY_OPTS, document: 'follows/{followId}' }, notificationHandler('onFollowCreated', 'data'))
exports.notifyOnChatWrite = onDocumentWritten({ ...NOTIFY_OPTS, document: 'chats/{chatId}' }, notificationHandler('onChatWritten', 'change'))
exports.notifyOnMessage = onDocumentCreated({ ...NOTIFY_OPTS, document: 'chats/{chatId}/messages/{messageId}' }, notificationHandler('onMessageCreated', 'data'))
exports.notifyOnStoryLike = onDocumentCreated({ ...NOTIFY_OPTS, document: 'storyLikes/{likeId}' }, notificationHandler('onStoryLikeCreated', 'data'))
exports.notifyOnStoryComment = onDocumentCreated({ ...NOTIFY_OPTS, document: 'stories/{storyId}/comments/{commentId}' }, notificationHandler('onStoryCommentCreated', 'data'))
exports.notifyOnStoryReaction = onDocumentWritten({ ...NOTIFY_OPTS, document: 'storyReactions/{reactionId}' }, notificationHandler('onStoryReactionWritten', 'change'))
exports.notifyOnCallCreated = onDocumentCreated({ ...NOTIFY_OPTS, document: 'calls/{callId}' }, notificationHandler('onCallCreated', 'data'))
exports.notifyOnCallUpdated = onDocumentUpdated({ ...NOTIFY_OPTS, document: 'calls/{callId}' }, notificationHandler('onCallUpdated', 'change'))
exports.notifyOnGroupCallCreated = onDocumentCreated({ ...NOTIFY_OPTS, document: 'groupCalls/{callId}' }, notificationHandler('onGroupCallCreated', 'data'))
exports.notifyOnGroupCallUpdated = onDocumentUpdated({ ...NOTIFY_OPTS, document: 'groupCalls/{callId}' }, notificationHandler('onGroupCallUpdated', 'change'))
exports.notifyOnGroupCallParticipant = onDocumentWritten({ ...NOTIFY_OPTS, document: 'groupCalls/{callId}/participants/{uid}' }, notificationHandler('onGroupCallParticipantWritten', 'change'))
exports.notifyOnCommunityRequestDeleted = onDocumentDeleted({ ...NOTIFY_OPTS, document: 'communityRequests/{requestId}' }, notificationHandler('onCommunityRequestDeleted', 'data'))
exports.notifyOnCommunityMemberUpdated = onDocumentUpdated({ ...NOTIFY_OPTS, document: 'communityMembers/{memberId}' }, notificationHandler('onCommunityMemberUpdated', 'change'))
exports.notifyOnCommunityAnnouncement = onDocumentCreated({ ...NOTIFY_OPTS, document: 'communities/{communityId}/announcements/{announcementId}', timeoutSeconds: 300 }, notificationHandler('onCommunityAnnouncementCreated', 'data'))
exports.notifyOnBadgeEarned = onDocumentCreated({ ...NOTIFY_OPTS, document: 'userBadges/{uid}/earned/{badgeId}' }, notificationHandler('onBadgeEarned', 'data'))
exports.notifyOnProgressUpdated = onDocumentUpdated({ ...NOTIFY_OPTS, document: 'userProgress/{uid}' }, notificationHandler('onProgressUpdated', 'change'))

/**
 * One-tap "Decline" from the Android incoming-call notification, which
 * works without opening the app (or while it's locked). Authorised by the
 * short-lived signed token the ring push carried (bound to this call and
 * this callee), not by a Firebase sign-in.
 */
exports.callAction = onRequest({ region: 'us-central1', cors: false }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('Method not allowed')
    return
  }
  const token = (req.body && req.body.token) || ''
  const claims = await notificationEngine().verifyCallActionToken(token)
  if (!claims || claims.action !== 'decline') {
    res.status(403).json({ ok: false })
    return
  }
  try {
    if (claims.collection === 'calls') {
      const ref = db().collection('calls').doc(claims.callId)
      await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref)
        if (!snap.exists) return
        const call = snap.data()
        if (call.calleeUid !== claims.uid || call.status !== 'ringing') return
        const now = FieldValue.serverTimestamp()
        tx.update(ref, { status: 'declined', updatedAt: now, endedAt: now })
      })
    } else {
      const callRef = db().collection('groupCalls').doc(claims.callId)
      const call = await callRef.get()
      if (call.exists && (call.data().participantUids || []).includes(claims.uid) && call.data().status !== 'ended') {
        const pRef = callRef.collection('participants').doc(claims.uid)
        await db().runTransaction(async (tx) => {
          const p = await tx.get(pRef)
          if (p.exists) return // already joined/declined
          tx.set(pRef, { uid: claims.uid, state: 'declined', leftAt: FieldValue.serverTimestamp() })
        })
      }
    }
    res.status(200).json({ ok: true })
  } catch (err) {
    console.error('[callAction] failed', { message: err && err.message })
    res.status(500).json({ ok: false })
  }
})

// ---------------------------------------------------------------------
// Secure Radar proximity — PREPARED, not deployed. See radar.js and
// SECURITY_ROLLOUT.md (repo root) for the rollout order. The client
// only calls this when built with VITE_SECURE_RADAR=true.
// ---------------------------------------------------------------------
const { makeRadarNearbyHandler } = require('./radar.js')

// ---------------------------------------------------------------------
// deleteMyAccount — server-side, resumable account deletion (see
// accountDeletion.js for the full deletion policy). Requires a sign-in
// within the last 5 minutes; deletes the Auth user last so a failed run
// can simply be retried.
// ---------------------------------------------------------------------
let accountDeletionInstance = null
exports.deleteMyAccount = onCall({ region: 'us-central1', timeoutSeconds: 540, memory: '512MiB' }, (request) => {
  if (!accountDeletionInstance) {
    const { makeAccountDeletion } = require('./accountDeletion.js')
    accountDeletionInstance = makeAccountDeletion({
      db: db(),
      bucket: bucket(),
      auth: admin.auth(),
      FieldValue: require('firebase-admin/firestore').FieldValue,
      HttpsError,
      log: (msg, details) => console.error('[deleteMyAccount]', msg, details)
    })
  }
  return accountDeletionInstance.handle(request)
})

// ---------------------------------------------------------------------
// Private media (privateMedia.js): short-lived, server-authorised access to
// chat and story media instead of permanent download links.
//   getPrivateMediaUrls  callable: checks participant / audience / blocks /
//                        suspension per path, returns 10-minute URLs
//   mediaProxy           HTTPS: serves proxy-token URLs (used whenever the
//                        Functions service account cannot sign URLs)
//   onPrivateMediaFinalized  Storage trigger: strips the permanent download
//                        token from every new chat/story/evidence upload
// ---------------------------------------------------------------------
// ---------------------------------------------------------------------
// Group chats (groupChats.js) — Phase 1 security fix (P0-2). Creating a
// group and adding members happen here, with a block check (both ways)
// between the inviter and every invitee; firestore.rules no longer lets a
// client create a group or add members directly.
// ---------------------------------------------------------------------
let groupChatsInstance = null
function groupChats() {
  if (!groupChatsInstance) {
    const { makeGroupChats } = require('./groupChats.js')
    groupChatsInstance = makeGroupChats({ db: db(), FieldValue: require('firebase-admin/firestore').FieldValue, HttpsError })
  }
  return groupChatsInstance
}
exports.createGroupChat = onCall({ region: 'us-central1' }, (request) => groupChats().createGroup(request))
exports.addGroupMembers = onCall({ region: 'us-central1' }, (request) => groupChats().addMembers(request))

const PROJECT_ID = process.env.GCLOUD_PROJECT || (process.env.FIREBASE_CONFIG ? JSON.parse(process.env.FIREBASE_CONFIG).projectId : '')
let privateMediaInstance = null
function privateMedia() {
  if (!privateMediaInstance) {
    const { makePrivateMedia } = require('./privateMedia.js')
    privateMediaInstance = makePrivateMedia({ db: db(), bucket: bucket(), HttpsError, log: (m, d) => console.error('[privateMedia]', m, d) })
  }
  return privateMediaInstance
}
// ---------------------------------------------------------------------
// reportClientError — scrubbed client crash reports → Cloud Error Reporting
// (clientErrors.js). PREPARED FOR LAUNCH: the app sends reports only when
// built with VITE_CRASH_REPORTING=on; deploying this function and that build
// both need explicit approval (docs/CRASH_REPORTING_PLAN.md).
// ---------------------------------------------------------------------
let clientErrorReporter = null
exports.reportClientError = onCall({ region: 'us-central1' }, (request) => {
  if (!clientErrorReporter) {
    const { makeClientErrorReporter } = require('./clientErrors.js')
    const { makeRateLimiter, LIMITS } = require('./rateLimit.js')
    clientErrorReporter = makeClientErrorReporter({ HttpsError, limiter: makeRateLimiter({ db: db(), HttpsError }), limits: LIMITS, logger: require('firebase-functions/logger') })
  }
  return clientErrorReporter.handle(request)
})

exports.getPrivateMediaUrls = onCall({ region: 'us-central1' }, (request) => {
  const { proxyBaseFor } = require('./privateMedia.js')
  return privateMedia().handle(request, { proxyBase: proxyBaseFor(request, PROJECT_ID) })
})
exports.mediaProxy = onRequest({ region: 'us-central1', timeoutSeconds: 300, memory: '256MiB', concurrency: 40 }, (req, res) => privateMedia().serveProxy(req, res))
// The Storage trigger must run in the bucket's region: set
// STORAGE_TRIGGER_REGION in functions/functions/.env.<project> to the
// default bucket's location before deploying (see SECURITY docs).
exports.onPrivateMediaFinalized = require('firebase-functions/v2/storage').onObjectFinalized(
  {
    region: process.env.STORAGE_TRIGGER_REGION || 'us-central1',
    // Default bucket from the deployed Firebase config (always set in
    // production); STORAGE_TRIGGER_BUCKET overrides; demo fallback for tests.
    bucket: process.env.STORAGE_TRIGGER_BUCKET || (process.env.FIREBASE_CONFIG && JSON.parse(process.env.FIREBASE_CONFIG).storageBucket) || `${PROJECT_ID}.appspot.com`,
    retry: true
  },
  async (event) => {
    const { stripDownloadToken } = require('./privateMediaTokens.js')
    await stripDownloadToken({ bucket: admin.storage().bucket(event.data.bucket), object: event.data })
  }
)

// ---------------------------------------------------------------------
// Moderation evidence (moderationEvidence.js + contentModeration.js):
// admin removals preserve a private copy first (180 days, legal holds),
// viewable only through device-bound admin functions with an audit entry.
// ---------------------------------------------------------------------
let evidenceInstance = null
function evidenceStore() {
  if (!evidenceInstance) {
    const { makeModerationEvidence } = require('./moderationEvidence.js')
    evidenceInstance = makeModerationEvidence({ db: db(), bucket: bucket(), log: (m, d) => console.error('[evidence]', m, d) })
  }
  return evidenceInstance
}
let contentModerationInstance = null
function contentModeration() {
  if (!contentModerationInstance) {
    const { makeContentModeration } = require('./contentModeration.js')
    contentModerationInstance = makeContentModeration({ db: db(), bucket: bucket(), evidence: evidenceStore() })
  }
  return contentModerationInstance
}
const EVIDENCE_URL_TTL_MS = 5 * 60 * 1000

exports.adminListEvidence = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, targetType, limit } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  return { cases: await evidenceStore().list({ limit: Number(limit) || 50, targetType: typeof targetType === 'string' ? targetType : null }) }
})

exports.adminGetEvidence = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, caseId } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!caseId || typeof caseId !== 'string') throw new HttpsError('invalid-argument', 'Missing caseId.')
  const record = await evidenceStore().get(caseId)
  if (!record) throw new HttpsError('not-found', 'This evidence no longer exists.')
  const { proxyBaseFor } = require('./privateMedia.js')
  const proxyBase = proxyBaseFor(request, PROJECT_ID)
  const media = await Promise.all((record.media || []).map(async (m) => {
    if (!m.path) return { ...m, url: null }
    const { url, expiresAtMs } = await privateMedia().mintUrl(m.path, session.createdByUid, { proxyBase, ttlMs: EVIDENCE_URL_TTL_MS })
    return { ...m, url, expiresAtMs }
  }))
  await logAdminAction({ adminUid: session.createdByUid, action: 'evidence_viewed', targetType: 'moderationEvidence', targetId: caseId, targetUid: record.ownerUid || null, reason: record.reportId ? `report:${record.reportId}` : undefined })
  return { evidence: { ...record, media } }
})

exports.adminSetEvidenceHold = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, caseId, hold, reason } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  if (!caseId || typeof caseId !== 'string' || typeof hold !== 'boolean') throw new HttpsError('invalid-argument', 'Missing caseId or hold.')
  // Phase 2D (F8): same path as every other legal hold (legalHolds.js): a
  // reason is required, and the hold, its history and the audit entry
  // (evidence_hold_set / evidence_hold_released) are written in one transaction.
  try {
    await legalHolds().setHold({ adminUid: session.createdByUid, kind: 'evidence', recordId: caseId, hold, reason })
  } catch (err) {
    if (err && err.code === 'not-found') throw new HttpsError('not-found', 'This evidence no longer exists.')
    throw err
  }
  return { ok: true }
})

// ---------------------------------------------------------------------
// Legal holds on photo-review records and verification documents
// (legalHolds.js; docs/LEGAL_HOLD_WORKFLOW.md). Device-bound Admin session;
// reason required; hold change + history + audit-log entry are atomic. A hold
// keeps the record out of the (not yet scheduled) retention sweeps.
// ---------------------------------------------------------------------
let legalHoldsInstance = null
const legalHolds = () => (legalHoldsInstance ||= require('./legalHolds.js').makeLegalHolds({ db: db(), FieldValue, HttpsError, bucket: bucket(), log: (msg, details) => console.error('[legalHolds]', msg, details) }))
exports.adminSetRecordHold = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, kind, recordId, hold, reason } = request.data || {}
  const session = await requireValidAdminSession(sessionToken, request)
  return legalHolds().setHold({ adminUid: session.createdByUid, kind, recordId, hold, reason })
})
exports.adminListRecordHolds = onAdminCall({ region: 'us-central1' }, async (request) => {
  const { sessionToken, kind, pageSize } = request.data || {}
  await requireValidAdminSession(sessionToken, request)
  return legalHolds().listHolds({ kind: kind || undefined, pageSize })
})

// Story media/likes/views cleanup when a story document is deleted (by its
// owner, an admin removal, or the retention job) — mediaCleanup.js.
exports.onStoryDeletedCleanup = onDocumentDeleted({ document: 'stories/{storyId}', region: 'us-central1', retry: true }, mediaCleanupHandler('onStoryDeleted'))

// ---------------------------------------------------------------------
// onStoryLikeWritten — keeps stories/{storyId}.likesCount equal to the real
// number of likes (recount in a transaction; idempotent under retries). Lets
// non-owners see the count while storyLikes stay private.
// ---------------------------------------------------------------------
exports.onStoryLikeWritten = onDocumentWritten(
  { document: 'storyLikes/{likeId}', region: 'us-central1', retry: true },
  (event) => {
    const { makeStoryLikeCounter } = require('./storyLikeCounter.js')
    return makeStoryLikeCounter({ db: db() }).onLikeWritten(event)
  }
)

// ---------------------------------------------------------------------
// Media cleanup on delete (mediaCleanup.js): when a message, post,
// Marketplace listing or Lost & Found item is deleted — by its owner, an
// admin, or account deletion — delete its own uploaded files. Only files in
// the owner's own folder that nothing else references; idempotent; retried
// on failure for up to a day.
// ---------------------------------------------------------------------
const MEDIA_EVENT_MAX_AGE_MS = 24 * 60 * 60 * 1000
function mediaCleanupHandler(kind) {
  return async (event) => {
    if (event.time && Date.now() - Date.parse(event.time) > MEDIA_EVENT_MAX_AGE_MS) return
    const data = event.data && event.data.exists !== false && typeof event.data.data === 'function' ? event.data.data() : null
    if (!data) return
    const { makeMediaCleanup } = require('./mediaCleanup.js')
    const cleaner = makeMediaCleanup({ db: db(), bucket: bucket() })
    const result = await cleaner[kind]({ ...event.params, data })
    if (result.deleted.length || result.skipped.length) console.log('[mediaCleanup]', kind, JSON.stringify({ params: event.params, deleted: result.deleted.length, skipped: result.skipped }))
  }
}
exports.onMessageDeletedCleanup = onDocumentDeleted({ document: 'chats/{chatId}/messages/{messageId}', region: 'us-central1', retry: true }, mediaCleanupHandler('onMessageDeleted'))
exports.onPostDeletedCleanup = onDocumentDeleted({ document: 'posts/{postId}', region: 'us-central1', retry: true }, mediaCleanupHandler('onPostDeleted'))
exports.onProductDeletedCleanup = onDocumentDeleted({ document: 'products/{productId}', region: 'us-central1', retry: true }, mediaCleanupHandler('onProductDeleted'))
exports.onLostFoundDeletedCleanup = onDocumentDeleted({ document: 'lostFound/{itemId}', region: 'us-central1', retry: true }, mediaCleanupHandler('onLostFoundDeleted'))

// ---------------------------------------------------------------------
// scheduledRetentionCleanup — ONE hourly scheduler job for all approved
// retention cleanups (one Cloud Scheduler job instead of one per cleanup):
//   - expired stories, 7 days after expiry (storyCleanup.js)
//   - Radar locations not refreshed for 1 hour (retentionCleanup.js)
//   - moderation-quarantine photos older than 7 days (retentionCleanup.js)
// Each part runs independently (one failing doesn't stop the others) and is
// idempotent and bounded per run.
// ---------------------------------------------------------------------
exports.scheduledRetentionCleanup = require('firebase-functions/v2/scheduler').onSchedule(
  { schedule: 'every 60 minutes', region: 'us-central1', timeoutSeconds: 540, memory: '512MiB' },
  async () => {
    const { makeStoryCleanup } = require('./storyCleanup.js')
    const { makeRadarCleanup, makeQuarantineCleanup } = require('./retentionCleanup.js')
    const log = (msg, details) => console.error('[scheduledRetentionCleanup]', msg, details)
    const parts = {
      stories: () => makeStoryCleanup({ db: db(), bucket: bucket(), log }).run(),
      radar: () => makeRadarCleanup({ db: db() }).run(),
      quarantine: () => makeQuarantineCleanup({ bucket: bucket() }).run(),
      evidence: () => evidenceStore().cleanupExpired(),
      staleRings: () => notificationTriggers().expireStaleRings({ nowMs: Date.now() })
    }
    const result = {}
    for (const [name, run] of Object.entries(parts)) {
      try {
        result[name] = await run()
      } catch (err) {
        result[name] = { error: String((err && err.message) || err).slice(0, 200) }
      }
    }
    console.log('[scheduledRetentionCleanup]', JSON.stringify(result))
  }
)

exports.radarNearby = onCall({ region: 'us-central1' }, (request) =>
  // FieldValue from the modular entry point: identical object in production,
  // and (unlike FieldValue) defined in the Functions emulator.
  makeRadarNearbyHandler({ db: db(), FieldValue: require('firebase-admin/firestore').FieldValue, HttpsError })(request)
)

// ---------------------------------------------------------------------
// TURN credentials — PREPARED, not deployed. Mints short-lived TURN
// credentials from Cloudflare Realtime TURN so no permanent TURN secret
// ever ships in the app. Requires (set before deploying):
//   firebase functions:secrets:set CLOUDFLARE_TURN_KEY_ID
//   firebase functions:secrets:set CLOUDFLARE_TURN_API_TOKEN
// The client only calls this when built with VITE_TURN_CREDENTIALS=function.
// ---------------------------------------------------------------------
const { makeTurnCredentialsHandler } = require('./turn.js')

// Per-user rate limited (turn.js: 10 requests per user per hour).
exports.getTurnCredentials = onCall(
  { region: 'us-central1', secrets: ['CLOUDFLARE_TURN_KEY_ID', 'CLOUDFLARE_TURN_API_TOKEN'] },
  (request) =>
    makeTurnCredentialsHandler({
      db: db(),
      HttpsError,
      fetchImpl: fetch,
      getSecrets: () => ({ keyId: process.env.CLOUDFLARE_TURN_KEY_ID, token: process.env.CLOUDFLARE_TURN_API_TOKEN })
    })(request)
)

// ---------------------------------------------------------------------
// Admin Control Center — read-only endpoints (adminControl.js). Each one
// requires a valid admin session (requireValidAdminSession) and never
// writes. PREPARED, not deployed.
// ---------------------------------------------------------------------
const { makeAdminControlHandlers } = require('./adminControl.js')
const adminControl = () => makeAdminControlHandlers({
  db,
  admin,
  requireValidAdminSession,
  HttpsError,
  privateMediaUrl: async (path, adminUid, request) => {
    const { proxyBaseFor } = require('./privateMedia.js')
    return (await privateMedia().mintUrl(path, adminUid || 'admin', { proxyBase: proxyBaseFor(request, PROJECT_ID), ttlMs: 5 * 60 * 1000 })).url
  }
})

exports.adminGetDashboard = onAdminCall({ region: 'us-central1', timeoutSeconds: 120 }, (request) => adminControl().getDashboard(request))
exports.adminSearchUsers = onAdminCall({ region: 'us-central1' }, (request) => adminControl().searchUsers(request))
exports.adminGetUserDetail = onAdminCall({ region: 'us-central1' }, (request) => adminControl().getUserDetail(request))
exports.adminGetReportContext = onAdminCall({ region: 'us-central1' }, (request) => adminControl().getReportContext(request))
exports.adminGetSystemHealth = onAdminCall({ region: 'us-central1' }, (request) => adminControl().getSystemHealth(request))

// ===================================================================
// ADMIN DEVICE AUTHORIZATION (adminDevice.js) — enrollment, device
// management and a public capability probe.
// ===================================================================
exports.adminGetCapabilities = onAdminCall({ region: 'us-central1' }, () => deviceAuth().getCapabilities())
exports.adminEnrollDeviceStart = onAdminCall({ region: 'us-central1' }, (request) => deviceAuth().enrollStart(request))
exports.adminEnrollDeviceFinish = onAdminCall({ region: 'us-central1' }, (request) => deviceAuth().enrollFinish(request))
exports.adminListDevices = onAdminCall({ region: 'us-central1' }, (request) => deviceAuth().listDevices(request))
exports.adminRevokeDevice = onAdminCall({ region: 'us-central1' }, async (request) => {
  const res = await deviceAuth().revokeDevice(request)
  // A revoked device must stop receiving Admin pushes immediately (also re-checked at send time).
  await adminPush().disableForDevice((request.data || {}).deviceId, 'device-revoked').catch(() => {})
  return res
})
exports.adminCreateEnrollmentCode = onAdminCall({ region: 'us-central1' }, (request) => deviceAuth().createEnrollmentCode(request))

// ===================================================================
// CAMPINITY NOTICE BOARD (notices.js) — admin-published, audience-targeted
// notices shown on each user's own Profile. Device-signed admin session
// required on every endpoint.
// ===================================================================
let noticeHandlers = null
function notices() {
  if (!noticeHandlers) {
    const { makeNoticeHandlers } = require('./notices.js')
    noticeHandlers = makeNoticeHandlers({ db, admin, requireValidAdminSession, HttpsError, logAdminAction, bucket })
  }
  return noticeHandlers
}
exports.adminListNotices = onAdminCall({ region: 'us-central1' }, (request) => notices().listNotices(request))
exports.adminSaveNotice = onAdminCall({ region: 'us-central1' }, (request) => notices().saveNotice(request))
exports.adminSetNoticeState = onAdminCall({ region: 'us-central1' }, (request) => notices().setNoticeState(request))
exports.adminDeleteNotice = onAdminCall({ region: 'us-central1' }, (request) => notices().deleteNotice(request))
exports.adminUploadNoticeImage = onAdminCall({ region: 'us-central1' }, (request) => notices().uploadNoticeImage(request))
