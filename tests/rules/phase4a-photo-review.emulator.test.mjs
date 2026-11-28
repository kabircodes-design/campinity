// Phase 4A · profile-photo MANUAL Admin review (replaces the OpenAI provider;
// no external service, no API key). Covers:
//  - rules: no unmoderated profile image; students read only their OWN review
//    status/submissions and can never write them (no self-approval);
//  - photoReview.js (real module, Firestore emulator, in-memory Storage fake):
//    submit / replace / cancel, Admin approve / reject (reason required),
//    replay and double approval, approval after cancel or replace, concurrent
//    approvals, path tricks, image swapping after submission;
//  - index.js: the Admin callables refuse without a valid device-bound Admin
//    session; moderateProfilePhoto needs no secret and only submits for review.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import path from 'node:path'
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore'
import { denied, FUNCTIONS, makeHarness, ok, requireFn } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-photo-review')
const { adb, as, FieldValue } = h
class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details } }
const PRESET = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><circle cx="100" cy="100" r="100" fill="url(#g)"/><text x="100" y="120">💻</text></svg>')}`

function fakeBucket() {
  const files = new Map()
  const b = {
    name: 'demo-bucket',
    files,
    file: (p) => ({
      path: p,
      exists: async () => [files.has(p)],
      getMetadata: async () => [{ size: String(files.get(p)?.bytes.length || 0), contentType: files.get(p)?.contentType || 'image/jpeg' }],
      download: async () => [files.get(p).bytes],
      copy: async (dest) => { if (!files.has(p)) throw new Error('no such file'); files.set(dest.path, { ...files.get(p) }) },
      delete: async () => { files.delete(p) },
      setMetadata: async (m) => { files.set(p, { ...files.get(p), meta: m }) }
    })
  }
  return b
}
let b, review, clock
const make = () => {
  const { makePhotoReview } = requireFn(path.join(FUNCTIONS, 'photoReview.js'))
  const { makeRateLimiter, LIMITS } = requireFn(path.join(FUNCTIONS, 'rateLimit.js'))
  let n = 0
  return makePhotoReview({ db: adb, bucket: () => b, FieldValue, HttpsError, limiter: makeRateLimiter({ db: adb, HttpsError, now: () => clock }), limits: LIMITS, randomUUID: () => `tok-${++n}-${Math.random().toString(36).slice(2)}`, now: () => clock, log: { error: () => {} } })
}
const upload = (uid, name = '1.jpg', bytes = 'IMG-A', contentType = 'image/jpeg') => { const p = `quarantine/profilePhotos/${uid}/${name}`; b.files.set(p, { bytes: Buffer.from(bytes), contentType }); return p }
const submit = (uid, quarantinePath, target) => review.submit({ auth: { uid }, data: { quarantinePath, ...(target ? { target } : {}) } })
const user = async (uid) => (await adb.doc(`users/${uid}`).get()).data()
const sub = async (id) => (await adb.doc(`profilePhotoSubmissions/${id}`).get()).data()
const statusOf = async (uid, t = 'photo') => (await adb.doc(`profilePhotoStatus/${uid}_${t}`).get()).data()

beforeEach(async () => {
  await h.reset()
  b = fakeBucket()
  clock = Date.now()
  review = make()
  await h.seedUsers({ alice: { avatar: '' }, bob: { avatar: '' } })
})
afterAll(() => h.close())

describe('rules: profile images and review records', () => {
  test('exploit: the owner sets an arbitrary avatar / photoURL / campusAvatarUrl (unmoderated)', async () => {
    await denied(updateDoc(doc(as('alice'), 'users/alice'), { avatar: 'https://unmoderated.example/x.jpg', avatarMode: 'photo' }))
    await denied(updateDoc(doc(as('alice'), 'users/alice'), { photoURL: 'https://unmoderated.example/x.jpg' }))
    await denied(updateDoc(doc(as('alice'), 'users/alice'), { campusAvatarUrl: 'https://unmoderated.example/y.png' }))
  })
  test('legit: remove the photo; pick a built-in illustrated avatar', async () => {
    await ok(updateDoc(doc(as('alice'), 'users/alice'), { avatar: '' }))
    await ok(updateDoc(doc(as('alice'), 'users/alice'), { campusAvatarUrl: PRESET, avatarMode: 'avatar' }))
  })
  test("students read only their OWN status and submissions — never another student's", async () => {
    const { submissionId } = await submit('bob', upload('bob'))
    await ok(getDoc(doc(as('bob'), 'profilePhotoStatus/bob_photo')))
    await ok(getDoc(doc(as('bob'), `profilePhotoSubmissions/${submissionId}`)))
    await denied(getDoc(doc(as('alice'), 'profilePhotoStatus/bob_photo')))
    await denied(getDoc(doc(as('alice'), `profilePhotoSubmissions/${submissionId}`)))
  })
  test('exploit: a student marks their own photo approved, or forges a submission', async () => {
    const { submissionId } = await submit('bob', upload('bob'))
    await denied(updateDoc(doc(as('bob'), `profilePhotoSubmissions/${submissionId}`), { status: 'approved', finalUrl: 'https://x.example/a.jpg' }))
    await denied(setDoc(doc(as('bob'), 'profilePhotoStatus/bob_photo'), { uid: 'bob', status: 'approved' }))
    await denied(setDoc(doc(as('bob'), 'profilePhotoSubmissions/fake'), { uid: 'bob', status: 'approved' }))
  })
})

describe('student: submit, replace, cancel', () => {
  test('submit: the server keeps a private copy, deletes the quarantine upload, status pending, nothing published', async () => {
    const q = upload('alice')
    const { submissionId, status } = await submit('alice', q)
    expect(status).toBe('pending')
    expect(b.files.has(q)).toBe(false)
    expect(b.files.has(`photoReviews/alice/${submissionId}.jpg`)).toBe(true)
    expect([...b.files.keys()].some((k) => k.startsWith('campusAvatars/'))).toBe(false)
    expect(await statusOf('alice')).toMatchObject({ status: 'pending', submissionId })
    expect((await user('alice')).avatar).toBe('')
  })
  test("exploits: someone else's upload, path traversal, nested paths, non-images, unknown target", async () => {
    await expect(submit('mallory', upload('alice'))).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(submit('mallory', 'quarantine/profilePhotos/mallory/../alice/1.jpg')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(submit('alice', 'quarantine/profilePhotos/alice/x/y.jpg')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(submit('alice', upload('alice', 'p.html', '<html>', 'text/html'))).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(submit('alice', upload('alice'), 'cover')).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(submit('alice', 'quarantine/profilePhotos/alice/missing.jpg')).rejects.toMatchObject({ code: 'not-found' })
  })
  test('a new submission replaces the pending one (old cancelled, its file deleted)', async () => {
    const first = await submit('alice', upload('alice', '1.jpg'))
    const second = await submit('alice', upload('alice', '2.jpg'))
    expect(await sub(first.submissionId)).toMatchObject({ status: 'cancelled', cancelReason: 'replaced' })
    expect(b.files.has(`photoReviews/alice/${first.submissionId}.jpg`)).toBe(false)
    expect(await statusOf('alice')).toMatchObject({ status: 'pending', submissionId: second.submissionId })
  })
  test('cancel: status cancelled, private copy deleted; cancelling again is a no-op', async () => {
    const { submissionId } = await submit('alice', upload('alice'))
    await expect(review.cancel({ auth: { uid: 'alice' }, data: {} })).resolves.toEqual({ status: 'cancelled' })
    expect(await sub(submissionId)).toMatchObject({ status: 'cancelled', cancelReason: 'by-user' })
    expect(b.files.has(`photoReviews/alice/${submissionId}.jpg`)).toBe(false)
    await expect(review.cancel({ auth: { uid: 'alice' }, data: {} })).resolves.toEqual({ status: 'cancelled' })
  })
  test('swapping the image after submitting has no effect: the Admin sees and publishes the submitted bytes', async () => {
    const { submissionId } = await submit('alice', upload('alice', '1.jpg', 'ORIGINAL'))
    upload('alice', '1.jpg', 'SWAPPED') // re-upload to the same quarantine name
    const prev = await review.adminPreview({ submissionId })
    expect(Buffer.from(prev.url.split(',')[1], 'base64').toString()).toBe('ORIGINAL')
    const res = await review.adminReview({ submissionId, decision: 'approved' })
    const published = [...b.files.entries()].find(([k]) => k.startsWith('campusAvatars/alice/'))
    expect(published[1].bytes.toString()).toBe('ORIGINAL')
    expect(res.status).toBe('approved')
  })
})

describe('Admin: approve / reject', () => {
  test('approve: published to campusAvatars/, profile written by the server, status approved, private copy removed', async () => {
    const { submissionId } = await submit('alice', upload('alice'))
    const res = await review.adminReview({ submissionId, decision: 'approved' })
    const s = await sub(submissionId)
    expect(s).toMatchObject({ status: 'approved', finalUrl: res.finalUrl })
    expect(s.finalPath.startsWith('campusAvatars/alice/')).toBe(true)
    expect(await user('alice')).toMatchObject({ avatar: res.finalUrl, avatarMode: 'photo' })
    expect(await statusOf('alice')).toMatchObject({ status: 'approved' })
    expect(b.files.has(`photoReviews/alice/${submissionId}.jpg`)).toBe(false)
  })
  test('approve a campus avatar: campusAvatarUrl + avatarMode avatar', async () => {
    const { submissionId } = await submit('alice', upload('alice'), 'campusAvatar')
    const res = await review.adminReview({ submissionId, decision: 'approved' })
    expect(await user('alice')).toMatchObject({ campusAvatarUrl: res.finalUrl, avatarMode: 'avatar' })
  })
  test('reject: a reason is required; the student sees it; nothing published; file deleted', async () => {
    const { submissionId } = await submit('alice', upload('alice'))
    await expect(review.adminReview({ submissionId, decision: 'rejected' })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(review.adminReview({ submissionId, decision: 'rejected', reason: ' x ' })).rejects.toMatchObject({ code: 'invalid-argument' })
    await review.adminReview({ submissionId, decision: 'rejected', reason: 'Please use a clear photo of yourself.' })
    expect(await statusOf('alice')).toMatchObject({ status: 'rejected', rejectionReason: 'Please use a clear photo of yourself.' })
    expect((await user('alice')).avatar).toBe('')
    expect([...b.files.keys()].some((k) => k.startsWith('campusAvatars/'))).toBe(false)
    expect(b.files.has(`photoReviews/alice/${submissionId}.jpg`)).toBe(false)
  })
  test('replay / double approval / approval after cancel or replacement are refused', async () => {
    const a = await submit('alice', upload('alice', '1.jpg'))
    await review.adminReview({ submissionId: a.submissionId, decision: 'approved' })
    await expect(review.adminReview({ submissionId: a.submissionId, decision: 'approved' })).rejects.toMatchObject({ code: 'failed-precondition' })
    await expect(review.adminReview({ submissionId: a.submissionId, decision: 'rejected', reason: 'changed my mind' })).rejects.toMatchObject({ code: 'failed-precondition' })
    const c = await submit('bob', upload('bob', '1.jpg'))
    await review.cancel({ auth: { uid: 'bob' }, data: {} })
    await expect(review.adminReview({ submissionId: c.submissionId, decision: 'approved' })).rejects.toMatchObject({ code: 'failed-precondition' })
    const r1 = await submit('bob', upload('bob', '2.jpg'))
    await submit('bob', upload('bob', '3.jpg'))
    await expect(review.adminReview({ submissionId: r1.submissionId, decision: 'approved' })).rejects.toMatchObject({ code: 'failed-precondition' })
    await expect(review.adminReview({ submissionId: 'nope', decision: 'approved' })).rejects.toMatchObject({ code: 'not-found' })
    await expect(review.adminReview({ submissionId: '../x', decision: 'approved' })).rejects.toMatchObject({ code: 'invalid-argument' })
  })
  test('concurrent approvals (two Admins / double click): exactly one succeeds, one public copy', async () => {
    const { submissionId } = await submit('alice', upload('alice'))
    const results = await Promise.allSettled([1, 2, 3].map(() => review.adminReview({ submissionId, decision: 'approved' })))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect([...b.files.keys()].filter((k) => k.startsWith('campusAvatars/alice/'))).toHaveLength(1)
  })
  test('approve vs. the student cancelling at the same moment: never both; consistent end state', async () => {
    const { submissionId } = await submit('alice', upload('alice'))
    await Promise.allSettled([review.adminReview({ submissionId, decision: 'approved' }), review.cancel({ auth: { uid: 'alice' }, data: {} })])
    const s = await sub(submissionId)
    expect(['approved', 'cancelled']).toContain(s.status)
    const published = [...b.files.keys()].filter((k) => k.startsWith('campusAvatars/alice/'))
    expect(published.length).toBe(s.status === 'approved' ? 1 : 0)
    expect((await user('alice')).avatar ? 'approved' : 'cancelled').toBe(s.status)
  })
  test('a claim left by a crashed approval is released after 2 minutes', async () => {
    const { submissionId } = await submit('alice', upload('alice'))
    await adb.doc(`profilePhotoSubmissions/${submissionId}`).update({ status: 'reviewing', claimId: 'dead', claimedAtMs: clock })
    await expect(review.adminReview({ submissionId, decision: 'approved' })).rejects.toMatchObject({ code: 'failed-precondition' })
    clock += 2 * 60 * 1000 + 1
    await expect(review.adminReview({ submissionId, decision: 'approved' })).resolves.toMatchObject({ status: 'approved' })
  })
  test('queue listing: pending first-class, history by status, submitter context', async () => {
    const a = await submit('alice', upload('alice'))
    const c = await submit('bob', upload('bob'))
    await review.adminReview({ submissionId: c.submissionId, decision: 'rejected', reason: 'Not a photo of you.' })
    const pending = await review.adminList({ status: 'pending' })
    expect(pending.items.map((i) => i.id)).toEqual([a.submissionId])
    expect(pending.items[0].submitter).toMatchObject({ displayName: 'alice', username: 'alice' })
    const rejected = await review.adminList({ status: 'rejected' })
    expect(rejected.items[0]).toMatchObject({ id: c.submissionId, rejectionReason: 'Not a photo of you.' })
  })
})

describe('index.js wiring', () => {
  test('Admin review callables refuse without a valid device-bound Admin session', async () => {
    process.env.GCLOUD_PROJECT = h.admin.app ? 'demo-campinity-rules' : 'demo-campinity-rules'
    process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: 'demo-campinity-rules' })
    const fns = requireFn(path.join(FUNCTIONS, 'index.js'))
    for (const name of ['adminListPhotoSubmissions', 'adminGetPhotoSubmissionPreview', 'adminReviewPhotoSubmission']) {
      await expect(fns[name].run({ data: { sessionToken: 'forged', submissionId: 'x', decision: 'approved' }, auth: { uid: 'alice' }, rawRequest: { headers: {} } })).rejects.toBeTruthy()
      await expect(fns[name].run({ data: {}, auth: { uid: 'alice' }, rawRequest: { headers: {} } })).rejects.toBeTruthy()
    }
  })
  test('moderateProfilePhoto needs NO secret (no OpenAI key) and only submits for review', async () => {
    const fns = requireFn(path.join(FUNCTIONS, 'index.js'))
    const ep = fns.moderateProfilePhoto.__endpoint
    expect(ep.secretEnvironmentVariables || []).toEqual([])
    expect(fns.submitProfilePhoto.__endpoint.secretEnvironmentVariables || []).toEqual([])
    const src = require('node:fs').readFileSync(path.join(FUNCTIONS, 'index.js'), 'utf8')
    expect(src).not.toMatch(/openaiProvider|OPENAI_API_KEY|api\.openai\.com/)
  })
})
