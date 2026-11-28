// Phase 4A · WS4 verified-college lock, server half. The Admin verification
// functions used to set only verifiedCampus: true, never WHICH college was
// verified. Now:
//  - approving a request records verifiedCollegeId (the request's college)
//    and, if the profile shows a different or no college, sets the profile to
//    the verified one (with its canonical name);
//  - adminSetUserVerification(true) records the profile's current college;
//  - an Admin reset (verified: false) clears verifiedCollegeId so the
//    student can change college and re-verify (decision D4).
// Real functions (index.js) through the real device-bound Admin session
// (adminTestAuth.mjs), Firestore emulator. Admin authentication unchanged.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { seedDevice, seedSession, withProof } from './adminTestAuth.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.resolve(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = process.env.FIRESTORE_EMULATOR_PORT || '8089'
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
process.env.GCLOUD_PROJECT = PROJECT
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT })

const fns = require(path.join(FUNCTIONS, 'index.js'))
const admin = require('firebase-admin')
const db = admin.firestore()
const { Timestamp } = admin.firestore
const ADMIN_UID = 'admin-p4a'
let dev, token
const callS = (name, data) => fns[name].run({ data: withProof({ sessionToken: token, ...data }, dev.privateKey), auth: { uid: ADMIN_UID }, rawRequest: { headers: {} } })
const user = async (uid) => (await db.doc(`users/${uid}`).get()).data()

beforeAll(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
})
beforeEach(async () => {
  dev = await seedDevice(db, Timestamp, { uid: ADMIN_UID })
  token = await seedSession(db, Timestamp, { uid: ADMIN_UID, deviceId: dev.deviceId })
  await db.doc('colleges/c1').set({ name: 'College One' })
  await db.doc('colleges/c2').set({ name: 'College Two' })
})
afterAll(() => Promise.all(admin.apps.map((a) => a.delete())))

describe('approving a verification request records the verified college', () => {
  test('same college on profile and request -> verifiedCollegeId set, profile unchanged', async () => {
    await db.doc('users/s1').set({ displayName: 's1', collegeId: 'c1', college: 'College One', verifiedCampus: false })
    await db.doc('verificationRequests/r1').set({ uid: 's1', collegeId: 'c1', status: 'pending' })
    await callS('adminReviewVerificationRequest', { requestId: 'r1', decision: 'approved' })
    expect(await user('s1')).toMatchObject({ verifiedCampus: true, verifiedCollegeId: 'c1', collegeId: 'c1', college: 'College One' })
  })
  test('student changed college after submitting -> verified for the REVIEWED college; profile set to it', async () => {
    await db.doc('users/s2').set({ displayName: 's2', collegeId: 'c2', college: 'College Two', verifiedCampus: false })
    await db.doc('verificationRequests/r2').set({ uid: 's2', collegeId: 'c1', status: 'pending' })
    await callS('adminReviewVerificationRequest', { requestId: 'r2', decision: 'approved' })
    expect(await user('s2')).toMatchObject({ verifiedCampus: true, verifiedCollegeId: 'c1', collegeId: 'c1', college: 'College One' })
  })
  test('older request without a college -> the profile college is recorded', async () => {
    await db.doc('users/s3').set({ displayName: 's3', collegeId: 'c2', college: 'College Two', verifiedCampus: false })
    await db.doc('verificationRequests/r3').set({ uid: 's3', status: 'pending' })
    await callS('adminReviewVerificationRequest', { requestId: 'r3', decision: 'approved' })
    expect(await user('s3')).toMatchObject({ verifiedCampus: true, verifiedCollegeId: 'c2', collegeId: 'c2' })
  })
  test('rejection changes nothing on the profile', async () => {
    await db.doc('users/s4').set({ displayName: 's4', collegeId: 'c1', verifiedCampus: false })
    await db.doc('verificationRequests/r4').set({ uid: 's4', collegeId: 'c1', status: 'pending' })
    await callS('adminReviewVerificationRequest', { requestId: 'r4', decision: 'rejected', reason: 'Image unclear' })
    const u = await user('s4')
    expect(u.verifiedCampus).toBe(false)
    expect(u.verifiedCollegeId).toBeUndefined()
  })
})

describe('adminSetUserVerification', () => {
  test('verify -> records the profile college; reset -> clears it so the student can move', async () => {
    await db.doc('users/s5').set({ displayName: 's5', collegeId: 'c2', college: 'College Two', verifiedCampus: false })
    await callS('adminSetUserVerification', { uid: 's5', verified: true })
    expect(await user('s5')).toMatchObject({ verifiedCampus: true, verifiedCollegeId: 'c2' })
    await callS('adminSetUserVerification', { uid: 's5', verified: false })
    const u = await user('s5')
    expect(u.verifiedCampus).toBe(false)
    expect(u.verifiedCollegeId).toBeUndefined()
    expect(u.collegeId).toBe('c2') // nothing else rewritten
  })
})
