// Phase 4A · WS7 verification and college request validation (audit P1-9
// shape part). verificationRequests only checked uid == caller (a request
// could arrive pre-"approved", with an Admin reviewer filled in, or carry
// anything); collegeRequests accepted ANY shape and size from any user. Now
// both accept exactly what the app writes: status 'pending', the caller as
// requester, bounded strings, and file references under the caller's own
// Storage paths. Reports were already shape-checked (unchanged).
import { afterAll, beforeEach, describe, test } from 'vitest'
import { addDoc, collection, doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { denied, makeHarness, ok } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-shapes')
const { as } = h
const studentIdUrl = (uid) => `https://firebasestorage.googleapis.com/v0/b/campinity-app.firebasestorage.app/o/${encodeURIComponent(`studentIds/${uid}`)}?alt=media&token=0f0e2c1a-1111-4222-8333-944455556666`
// verificationService.submitVerificationRequest
const docRequest = (uid, id, extra = {}) => ({ uid, collegeId: 'c1', status: 'pending', documentPath: `verificationDocuments/${uid}/${id}/1700000000000-id.jpg`, createdAt: serverTimestamp(), reviewedAt: null, reviewedBy: null, ...extra })
// userProfile.createVerificationRequest (onboarding)
const onboardingRequest = (uid, extra = {}) => ({ uid, name: 'Carol D', college: 'College One', idCardUrl: studentIdUrl(uid), verificationMethod: 'college_id', status: 'pending', submittedAt: serverTimestamp(), ...extra })
// AddCollegePage
const collegeRequest = (uid, extra = {}) => ({ name: 'New College of Arts', location: 'Pune, Maharashtra', requestedBy: uid, status: 'pending', createdAt: serverTimestamp(), ...extra })

beforeEach(async () => {
  await h.reset()
  await h.seedUsers({ carol: { verifiedCampus: false }, dave: { verifiedCampus: false } })
})
afterAll(() => h.close())

describe('verificationRequests: exploits (refused)', () => {
  test("arrives already 'approved', or with a reviewer filled in", async () => {
    await denied(setDoc(doc(as('carol'), 'verificationRequests/r1'), docRequest('carol', 'r1', { status: 'approved' })))
    await denied(setDoc(doc(as('carol'), 'verificationRequests/r1'), docRequest('carol', 'r1', { reviewedBy: 'admin', reviewedAt: serverTimestamp() })))
  })
  test('for someone else, or pointing at someone else\'s documents', async () => {
    await denied(setDoc(doc(as('carol'), 'verificationRequests/r1'), docRequest('dave', 'r1')))
    await denied(setDoc(doc(as('carol'), 'verificationRequests/r1'), docRequest('carol', 'r1', { documentPath: 'verificationDocuments/dave/r9/id.jpg' })))
    await denied(addDoc(collection(as('carol'), 'verificationRequests'), onboardingRequest('carol', { idCardUrl: studentIdUrl('dave') })))
    await denied(addDoc(collection(as('carol'), 'verificationRequests'), onboardingRequest('carol', { idCardUrl: 'https://evil.example/id.jpg' })))
  })
  test('unknown fields, an unknown method, or oversized text', async () => {
    await denied(setDoc(doc(as('carol'), 'verificationRequests/r1'), docRequest('carol', 'r1', { priority: 'urgent' })))
    await denied(addDoc(collection(as('carol'), 'verificationRequests'), onboardingRequest('carol', { verificationMethod: 'auto_approve' })))
    await denied(addDoc(collection(as('carol'), 'verificationRequests'), onboardingRequest('carol', { name: 'x'.repeat(500) })))
  })
})

describe('collegeRequests: exploits (refused)', () => {
  test('arbitrary shape and size', () =>
    denied(addDoc(collection(as('carol'), 'collegeRequests'), { junk: 'x'.repeat(200000), anything: true })))
  test("in someone else's name, or pre-approved", async () => {
    await denied(addDoc(collection(as('carol'), 'collegeRequests'), collegeRequest('dave')))
    await denied(addDoc(collection(as('carol'), 'collegeRequests'), collegeRequest('carol', { status: 'approved' })))
  })
  test('oversized name or location', async () => {
    await denied(addDoc(collection(as('carol'), 'collegeRequests'), collegeRequest('carol', { name: 'x'.repeat(300) })))
    await denied(addDoc(collection(as('carol'), 'collegeRequests'), collegeRequest('carol', { location: 'x'.repeat(300) })))
  })
})

describe('the app\'s real payloads (allowed)', () => {
  test('ID-document request (VerifyCollegePage → submitVerificationRequest)', () =>
    ok(setDoc(doc(as('carol'), 'verificationRequests/r1'), docRequest('carol', 'r1'))))
  test('…without a college yet', () =>
    ok(setDoc(doc(as('carol'), 'verificationRequests/r2'), docRequest('carol', 'r2', { collegeId: null }))))
  test('onboarding requests: student ID and college email (CampusVerificationOptions → createVerificationRequest)', async () => {
    await ok(addDoc(collection(as('carol'), 'verificationRequests'), onboardingRequest('carol')))
    const { idCardUrl, ...rest } = onboardingRequest('carol', { verificationMethod: 'college_email' })
    void idCardUrl
    await ok(addDoc(collection(as('carol'), 'verificationRequests'), rest))
  })
  test('add-a-college request (AddCollegePage)', () =>
    ok(addDoc(collection(as('carol'), 'collegeRequests'), collegeRequest('carol'))))
})
