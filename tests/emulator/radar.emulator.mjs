// Secure Radar (radarNearby) — runs against the LOCAL Firebase emulators
// (Auth 9199, Firestore 8189, Functions 5001; demo project only).
//   node tests/emulator/radar.emulator.mjs
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const PROJECT = process.env.EMU_PROJECT || 'demo-campinity-e2e'
if (!/^demo-/.test(PROJECT)) throw new Error('Refusing to run against a non-demo project')
const FN = `http://127.0.0.1:5001/${PROJECT}/us-central1`
const AUTH = 'http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1'
const FS = `http://127.0.0.1:8189/v1/projects/${PROJECT}/databases/(default)/documents`
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8189'
const fnDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../functions/functions')
const require = createRequire(path.join(fnDir, 'package.json'))
const admin = require('firebase-admin')
admin.initializeApp({ projectId: PROJECT })
const db = admin.firestore()

const results = []
const check = (n, ok, d = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + String(d).slice(0, 180) : ''}`) }
async function user(label, profile) {
  const email = `${label}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}@e2e.test`
  const r = await (await fetch(`${AUTH}/accounts:signUp?key=demo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Campus!Pass2026', returnSecureToken: true }) })).json()
  await db.doc(`users/${r.localId}`).set({ uid: r.localId, email, profileCompleted: true, ...profile })
  return { uid: r.localId, idToken: r.idToken }
}
async function radar(u, lat, lng) {
  const res = await fetch(`${FN}/radarNearby`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.idToken}` }, body: JSON.stringify({ data: { lat, lng, accuracy: 10 } }) })
  const b = await res.json()
  return b.error ? { ok: false, code: String(b.error.status).toLowerCase().replace(/_/g, '-'), message: b.error.message } : { ok: true, data: b.result }
}

const COL = `college-${Date.now()}`
const base = { verifiedCampus: true, collegeId: COL, radarVisible: true }
const A = await user('ra', base)
const B = await user('rb', base)
const C = await user('rc', { ...base, radarVisible: false })
const D = await user('rd', { ...base, collegeId: 'other-college' })
const E = await user('re', { ...base, verifiedCampus: false })
const lat = 19.076, lng = 72.8777 // ~100 m apart below
for (const [u, dLat] of [[B, 0.0009], [C, 0.0008], [D, 0.0007]]) {
  const r = await radar(u, lat + dLat, lng)
  if (!r.ok && u !== C) console.log('seed call failed', r.code, r.message)
}
const a = await radar(A, lat, lng)
const uids = (a.data?.nearby || []).map((n) => n.uid)
check('opted-in verified student sees the nearby opted-in student of the SAME college', a.ok && uids.includes(B.uid), JSON.stringify(a.data || a).slice(0, 160))
check('not opted in (radarVisible false) and other-college students are NOT returned', !uids.includes(C.uid) && !uids.includes(D.uid))
const nB = (a.data?.nearby || []).find((n) => n.uid === B.uid) || {}
check('only an approximate distance is returned (multiple of 50 m), never coordinates', nB.distanceMeters % 50 === 0 && nB.distanceMeters >= 50 && !('lat' in nB) && !('lng' in nB) && !JSON.stringify(a.data).includes(String(lat + 0.0009)), JSON.stringify(nB))
const e = await radar(E, lat, lng)
check('unverified student → refused', !e.ok && e.code === 'permission-denied', e.message)
const c = await radar(C, lat, lng)
check('student who has not opted in gets nothing and nothing is stored', c.ok && c.data?.optedIn === false && !(await db.doc(`radarLocations/${C.uid}`).get()).exists)
const again = await radar(A, lat, lng)
check('server rate limit: a second lookup within 5 s is refused', !again.ok && again.code === 'resource-exhausted', again.message)
const direct = await fetch(`${FS}/radarLocations/${B.uid}`, { headers: { Authorization: `Bearer ${A.idToken}` } })
check("a student CANNOT read another student's stored location directly (rules)", direct.status === 403, `HTTP ${direct.status}`)
const own = await fetch(`${FS}/radarLocations/${A.uid}`, { headers: { Authorization: `Bearer ${A.idToken}` } })
check('…but can read their own', own.status === 200, `HTTP ${own.status}`)
console.log(`${results.filter(Boolean).length}/${results.length} passed`)
process.exit(results.every(Boolean) ? 0 : 1)
