// Admin security regression suite — runs against the LOCAL Firebase emulators
// (Auth 9199, Firestore 8189, Functions 5001; demo project only). Calls the
// real callable endpoints over HTTP with real Auth-emulator ID tokens, real
// P-256 device keys and real signed request proofs.
//
//   1. Start emulators from a folder whose firebase.json points "functions"
//      at functions/functions (Node 20), project demo-campinity-e2e.
//   2. node tests/emulator/admin-security.emulator.mjs
//
// Never point this at a real project: it refuses anything but demo-*.
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const PROJECT = process.env.EMU_PROJECT || 'demo-campinity-e2e'
if (!/^demo-/.test(PROJECT)) throw new Error('Refusing to run against a non-demo project')
const HOST = '127.0.0.1'
const FN = `http://${HOST}:5001/${PROJECT}/us-central1`
const AUTH = `http://${HOST}:9199/identitytoolkit.googleapis.com/v1`
process.env.FIRESTORE_EMULATOR_HOST = `${HOST}:8189`
process.env.FIREBASE_AUTH_EMULATOR_HOST = `${HOST}:9199`

const here = path.dirname(fileURLToPath(import.meta.url))
const fnDir = path.resolve(here, '../../functions/functions')
const require = createRequire(path.join(fnDir, 'package.json'))
const admin = require('firebase-admin')
const { Timestamp } = require('firebase-admin/firestore')
const { createEnrollmentCodeRecord, _internal } = require(path.join(fnDir, 'adminDevice.js'))
admin.initializeApp({ projectId: PROJECT })
const db = admin.firestore()

const results = []
const check = (name, ok, detail = '') => {
  results.push([name, !!ok])
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 180) : ''}`)
}

// ---------------------------------------------------------------- helpers
async function newUser(label) {
  const email = `${label}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}@e2e.test`
  const r = await (await fetch(`${AUTH}/accounts:signUp?key=demo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Campus!Pass2026', returnSecureToken: true }) })).json()
  return { uid: r.localId, idToken: r.idToken, email }
}
/** Calls a callable; returns { ok, data } or { ok:false, code, message }. */
async function call(name, data, user) {
  const res = await fetch(`${FN}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: `Bearer ${user.idToken}` } : {}) }, body: JSON.stringify({ data: data || {} }) })
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch { return { ok: false, code: `http-${res.status}`, message: text.slice(0, 120) } }
  if (body.error) return { ok: false, code: String(body.error.status || '').toLowerCase().replace(/_/g, '-'), message: body.error.message || '' }
  return { ok: true, data: body.result }
}
function newDeviceKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return { privateKey, spki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }
}
const sign = (key, message) => crypto.sign('sha256', Buffer.from(message, 'utf8'), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64')
/** A privileged request body with a fresh device proof (what the admin client sends). */
function withProof(key, sessionToken, data = {}, { ts = Date.now(), nonce = crypto.randomBytes(18).toString('base64url') } = {}) {
  const body = { ...data, sessionToken }
  const message = _internal.messages.call(_internal.sha256hex(sessionToken), ts, nonce, _internal.bodyHashOf(body))
  return { ...body, deviceProof: { ts, nonce, sig: sign(key, message) } }
}
async function enroll(user, key, password) {
  const { code } = await createEnrollmentCodeRecord(db, Timestamp, { createdVia: 'test', forUid: null })
  const start = await call('adminEnrollDeviceStart', { password, enrollmentCode: code, publicKey: key.spki, label: 'Test browser', platform: 'web' }, user)
  if (!start.ok || !start.data?.ok) return { start }
  const finish = await call('adminEnrollDeviceFinish', { challengeId: start.data.challengeId, signature: sign(key, _internal.messages.enroll(start.data.challengeId, start.data.nonce)) }, user)
  return { start, finish }
}
async function login(user, key, deviceId, password) {
  const start = await call('adminLogin', { password, deviceId }, user)
  if (!start.ok || !start.data?.ok) return { start }
  const finish = await call('adminLoginFinish', { challengeId: start.data.challengeId, signature: sign(key, _internal.messages.login(start.data.challengeId, start.data.nonce, deviceId)) }, user)
  return { start, finish }
}
const clearLock = (uid) => db.collection('adminAuthAttempts').doc(uid).delete().catch(() => {})
const SAFE = (r) => !/DEBUG|stack|at [A-Za-z_.]+ \(|Error:|ECONN|FAILED_PRECONDITION:|index\.js/i.test(r.message || '')

// ---------------------------------------------------------------- setup (emulator data only)
await db.doc('adminSession/config').delete().catch(() => {})
const owner = await newUser('owner')
const student = await newUser('student')
const outsider = await newUser('outsider')
await db.doc(`platformAdmins/${owner.uid}`).set({ note: 'TEST-ONLY emulator owner' })
const PASSWORD = 'Emulator-Only-Admin-Pass-2026'

// ---------------------------------------------------------------- password setup
let r = await call('setAdminPassword', { password: PASSWORD }, student)
check('setAdminPassword: student (not allowlisted) → permission-denied', !r.ok && r.code === 'permission-denied', `${r.code} ${r.message}`)
r = await call('checkAdminPasswordExists', {}, student)
check('checkAdminPasswordExists: student → permission-denied (no setup oracle)', !r.ok && r.code === 'permission-denied', r.code)
r = await call('setAdminPassword', { password: 'short' }, owner)
check('setAdminPassword: owner, weak password → invalid-argument', !r.ok && r.code === 'invalid-argument', r.message)
r = await call('setAdminPassword', { password: PASSWORD }, owner)
check('setAdminPassword: owner → created', r.ok && r.data?.ok === true)
r = await call('setAdminPassword', { password: 'Another-Long-Password-1' }, owner)
check('setAdminPassword: can never overwrite (failed-precondition)', !r.ok && r.code === 'failed-precondition', r.message)
const cfg = (await db.doc('adminSession/config').get()).data()
check('password stored as scrypt hash + salt only', cfg && cfg.hash && cfg.salt && !JSON.stringify(cfg).includes(PASSWORD))

// ---------------------------------------------------------------- enrollment + authorized use
const ownerKey = newDeviceKey()
const e1 = await enroll(owner, ownerKey, PASSWORD)
const session = e1.finish?.data
check('owner enrolls a device (allowlist + code + password + key proof) → session', e1.finish?.ok && session?.sessionToken && session?.deviceId, JSON.stringify(e1.start).slice(0, 120))
r = await call('adminListVerificationRequests', withProof(ownerKey, session.sessionToken), owner)
check('AUTHORIZED: owner session + fresh device proof → admin list works', r.ok && Array.isArray(r.data?.requests), r.code)

// ---------------------------------------------------------------- unauthorized accounts
const outsiderKey = newDeviceKey()
const e2 = await enroll(outsider, outsiderKey, PASSWORD)
check('UNAUTHORIZED: non-allowlisted account with a VALID code + CORRECT password + key → refused', !e2.start.ok && e2.start.code === 'permission-denied' && !e2.finish, `${e2.start.code} ${e2.start.message}`)
const ADMIN_ACTIONS = ['adminResolveReport', 'adminListReports', 'adminGetOverviewCounts', 'adminListVerificationRequests', 'adminGetVerificationDocumentUrl', 'adminReviewVerificationRequest', 'adminListAchievementSubmissions', 'adminReviewAchievementSubmission', 'adminListCollegeRequests', 'adminReviewCollegeRequest', 'adminSetUserVerification', 'adminModerateContent', 'adminListLostFound', 'adminModerateLostFoundItem', 'adminListMarketplaceProducts', 'adminModerateProduct', 'adminSetUserModerationStatus', 'adminListCommunities', 'adminListCommunityMembers', 'adminModerateCommunityMember', 'adminSendNotification', 'adminSetAnnouncementPinned', 'adminDeleteAnnouncement', 'adminListAuditLog', 'adminListDevices', 'adminRevokeDevice', 'adminCreateEnrollmentCode']
const studentResults = await Promise.all(ADMIN_ACTIONS.map((n) => call(n, { sessionToken: 'x'.repeat(64) }, student).then((x) => [n, x])))
const leaked = studentResults.filter(([, x]) => x.ok || x.code !== 'unauthenticated')
check(`STUDENT: all ${ADMIN_ACTIONS.length} privileged admin functions refuse a student (no/forged session)`, leaked.length === 0, leaked.map(([n, x]) => `${n}:${x.code}`).join(', '))
const anon = await call('adminListVerificationRequests', { sessionToken: 'x'.repeat(64) })
check('signed-out caller → refused', !anon.ok, anon.code)

// ---------------------------------------------------------------- proof / session misuse
r = await call('adminListVerificationRequests', { sessionToken: session.sessionToken }, owner)
check('session token WITHOUT device proof → refused', !r.ok && r.code === 'unauthenticated', r.message)
r = await call('adminListVerificationRequests', withProof(newDeviceKey(), session.sessionToken), owner)
check('proof signed by a DIFFERENT key (stolen token) → refused', !r.ok && r.code === 'unauthenticated', r.message)
const fixed = withProof(ownerKey, session.sessionToken, {}, { nonce: 'replay-nonce-' + crypto.randomBytes(8).toString('hex') })
const first = await call('adminListVerificationRequests', fixed, owner)
r = await call('adminListVerificationRequests', fixed, owner)
check('REPLAY of an exact signed request → refused', first.ok && !r.ok && /already used/i.test(r.message), r.message)
r = await call('adminListVerificationRequests', withProof(ownerKey, session.sessionToken, {}, { ts: Date.now() - 5 * 60 * 1000 }), owner)
check('stale proof (5 min old) → refused', !r.ok && r.code === 'unauthenticated', r.message)
r = await call('adminListVerificationRequests', withProof(ownerKey, session.sessionToken), student)
check('owner session + valid proof but called from ANOTHER account → refused', !r.ok && r.code === 'unauthenticated', r.message)
const tampered = withProof(ownerKey, session.sessionToken, { pageSize: 5 })
tampered.pageSize = 100
r = await call('adminListVerificationRequests', tampered, owner)
check('request body changed after signing → refused', !r.ok && r.code === 'unauthenticated', r.message)

// ---------------------------------------------------------------- allowlist removal mid-session
await db.doc(`platformAdmins/${owner.uid}`).delete()
r = await call('adminListVerificationRequests', withProof(ownerKey, session.sessionToken), owner)
check('REVOKED ADMIN: removed from platformAdmins → the live session is refused immediately', !r.ok && r.code === 'permission-denied', `${r.code} ${r.message}`)
check('…and that session was deleted server-side', !(await db.collection('adminSession').doc('tokens').collection('items').doc(_internal.sha256hex(session.sessionToken)).get()).exists)
await db.doc(`platformAdmins/${owner.uid}`).set({ note: 'TEST-ONLY emulator owner' })
await clearLock(owner.uid)

// ---------------------------------------------------------------- login flow, expiry
let lg = await login(owner, ownerKey, session.deviceId, PASSWORD)
const s2 = lg.finish?.data
check('owner signs in again on the enrolled device (password + device signature) → new session', lg.finish?.ok && s2?.sessionToken, JSON.stringify(lg.start).slice(0, 100))
const s2ref = db.collection('adminSession').doc('tokens').collection('items').doc(_internal.sha256hex(s2.sessionToken))
await s2ref.update({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) })
r = await call('adminListVerificationRequests', withProof(ownerKey, s2.sessionToken), owner)
check('EXPIRED session (absolute 8 h) → refused and deleted', !r.ok && /expired/i.test(r.message) && !(await s2ref.get()).exists, r.message)
lg = await login(owner, ownerKey, session.deviceId, PASSWORD)
const s3 = lg.finish.data
const s3ref = db.collection('adminSession').doc('tokens').collection('items').doc(_internal.sha256hex(s3.sessionToken))
await s3ref.update({ idleExpiresAt: Timestamp.fromMillis(Date.now() - 1000) })
r = await call('adminListVerificationRequests', withProof(ownerKey, s3.sessionToken), owner)
check('IDLE session (30 min) → refused', !r.ok && /expired/i.test(r.message), r.message)

// ---------------------------------------------------------------- device revocation
lg = await login(owner, ownerKey, session.deviceId, PASSWORD)
const s4 = lg.finish.data
const key2 = newDeviceKey()
const codeFromDevice = await call('adminCreateEnrollmentCode', withProof(ownerKey, s4.sessionToken), owner)
check('enrolled device can approve a new device (one-time code)', codeFromDevice.ok && /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(codeFromDevice.data?.code || ''), codeFromDevice.code)
const st2 = await call('adminEnrollDeviceStart', { password: PASSWORD, enrollmentCode: codeFromDevice.data.code, publicKey: key2.spki, label: 'Second', platform: 'web' }, owner)
const fin2 = await call('adminEnrollDeviceFinish', { challengeId: st2.data.challengeId, signature: sign(key2, _internal.messages.enroll(st2.data.challengeId, st2.data.nonce)) }, owner)
r = await call('adminRevokeDevice', withProof(ownerKey, s4.sessionToken, { deviceId: fin2.data.deviceId }), owner)
check('owner revokes the second device', r.ok && r.data?.ok, r.code)
r = await call('adminListVerificationRequests', withProof(key2, fin2.data.sessionToken), owner)
check('REVOKED DEVICE: its session is refused immediately', !r.ok && r.code === 'unauthenticated', r.message)
lg = await login(owner, key2, fin2.data.deviceId, PASSWORD)
check('REVOKED DEVICE: cannot sign in again (checked before the password)', !lg.start.ok && lg.start.code === 'permission-denied', lg.start.message)
await clearLock(owner.uid)

// ---------------------------------------------------------------- brute force
let wrong = []
for (let i = 0; i < 5; i++) wrong.push(await call('adminLogin', { password: 'wrong-' + i, deviceId: session.deviceId }, owner))
r = await call('adminLogin', { password: PASSWORD, deviceId: session.deviceId }, owner)
check('BRUTE FORCE: 5 wrong passwords → account locked; even the RIGHT password is refused', wrong.slice(0, 4).every((x) => x.ok && x.data?.ok === false) && !r.ok && r.code === 'resource-exhausted', `${wrong.map((x) => x.ok ? 'ok:false' : x.code).join(',')} → ${r.code} ${r.message}`)
await clearLock(owner.uid)
const { code: c3 } = await createEnrollmentCodeRecord(db, Timestamp, { createdVia: 'test', forUid: owner.uid })
const k3 = newDeviceKey()
for (let i = 0; i < 3; i++) await call('adminEnrollDeviceStart', { password: 'nope-' + i, enrollmentCode: c3, publicKey: k3.spki, label: 'x', platform: 'web' }, owner)
await clearLock(owner.uid)
r = await call('adminEnrollDeviceStart', { password: PASSWORD, enrollmentCode: c3, publicKey: k3.spki, label: 'x', platform: 'web' }, owner)
check('BRUTE FORCE: an enrollment code dies after 3 wrong passwords', !r.ok && r.code === 'permission-denied', r.message)
await clearLock(owner.uid)
r = await call('adminLogin', { password: PASSWORD, deviceId: 'f'.repeat(32) }, owner)
check('unknown device → refused before any password check', !r.ok && r.code === 'permission-denied', r.message)
await clearLock(owner.uid)

// ---------------------------------------------------------------- verification queue (known issues)
const onboarding = await newUser('onboarding')
await admin.auth().updateUser(onboarding.uid, { displayName: 'Onboarding Student' })
await db.doc(`users/${onboarding.uid}`).set({ uid: onboarding.uid, profileCompleted: false, verificationStatus: 'pending' }) // no name yet
await db.collection('verificationRequests').add({ uid: onboarding.uid, collegeId: null, status: 'pending', verificationMethod: 'college_id', documentPath: `verificationDocuments/${onboarding.uid}/x/id-card.jpg`, createdAt: Timestamp.now(), reviewedAt: null, reviewedBy: null })
const verifiedUser = await newUser('verified')
await db.doc(`users/${verifiedUser.uid}`).set({ uid: verifiedUser.uid, fullName: 'Already Verified', profileCompleted: true, verifiedCampus: true })
const staleRef = await db.collection('verificationRequests').add({ uid: verifiedUser.uid, collegeId: null, status: 'pending', verificationMethod: 'college_id', documentPath: `verificationDocuments/${verifiedUser.uid}/y/id-card.jpg`, createdAt: Timestamp.now(), reviewedAt: null, reviewedBy: null })
r = await call('adminListVerificationRequests', withProof(ownerKey, s4.sessionToken), owner)
const ob = (r.data?.requests || []).find((x) => x.uid === onboarding.uid)
check('QUEUE: onboarding student (no profile name yet) shows the sign-up name + email, not "Unknown user"', ob && ob.displayName === 'Onboarding Student' && ob.email === onboarding.email && ob.profileCompleted === false, JSON.stringify(ob))
const sv = (r.data?.requests || []).find((x) => x.uid === verifiedUser.uid)
check('QUEUE: listing is READ-ONLY — an already-verified student’s request is flagged, not changed', sv?.alreadyVerified === true && (await staleRef.get()).data().status === 'pending', `${sv?.alreadyVerified} ${(await staleRef.get()).data().status}`)

// ---------------------------------------------------------------- legacy + error safety
for (const legacy of ['setAdminPasscode', 'verifyAdminPasscode', 'checkAdminPasscodeExists']) {
  const x = await call(legacy, { passcode: '123456' }, owner)
  check(`legacy ${legacy} is gone`, !x.ok && /not-found|http-404/.test(x.code), x.code)
}
const errs = [e2.start, ...studentResults.map(([, x]) => x), anon, r]
check('no error message exposes internals (stack, DEBUG, file paths)', errs.every(SAFE), errs.find((x) => !SAFE(x))?.message)

console.log(`${results.filter(([, ok]) => ok).length}/${results.length} passed`)
process.exit(results.every(([, ok]) => ok) ? 0 : 1)
