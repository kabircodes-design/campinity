// Phase 2E — security and safety fixes (local; nothing deployed):
//  F7  a photo-review submission on legal hold keeps its private review image
//      through every decision (approve / reject / Admin cancel / user withdraw
//      / replace); without a hold, behaviour is unchanged;
//  S1  xpLog entries are owner-only (they embedded chat/message ids, follows,
//      saves and joined communities);
//  S2  a community admin can no longer demote or remove the OWNER's membership;
//  S4  the draft verification sweep claims each record (hold refused mid-purge,
//      claim cleared afterwards);
//  S5  the first-time Admin password setup is create-only (no silent overwrite).
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import path from 'node:path'
import { collection, deleteDoc, doc, getDoc, getDocs, updateDoc } from 'firebase/firestore'
import { denied, FUNCTIONS, makeHarness, ok, requireFn } from './phase4a-helpers.mjs'

const h = makeHarness('p2e-security')
const { adb, as, FieldValue } = h
class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details } }
const REASON = 'Appeal received from the student on 2026-11-20'

function fakeBucket() {
  const files = new Map()
  return {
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
}
let b, review
const make = () => {
  const { makePhotoReview } = requireFn(path.join(FUNCTIONS, 'photoReview.js'))
  const { makeRateLimiter, LIMITS } = requireFn(path.join(FUNCTIONS, 'rateLimit.js'))
  let n = 0
  return makePhotoReview({ db: adb, bucket: () => b, FieldValue, HttpsError, limiter: makeRateLimiter({ db: adb, HttpsError }), limits: { ...LIMITS, photoModeration: { max: 1000, windowMs: 60000, message: 'x' } }, randomUUID: () => `tok-${++n}` })
}
const holds = () => requireFn(path.join(FUNCTIONS, 'legalHolds.js')).makeLegalHolds({ db: adb, FieldValue, HttpsError })
const hold = (id) => holds().setHold({ adminUid: 'admin-uid', kind: 'photoReview', recordId: id, hold: true, reason: REASON })
const upload = (uid, name) => { const p = `quarantine/profilePhotos/${uid}/${name}`; b.files.set(p, { bytes: Buffer.from(`IMG-${name}`), contentType: 'image/jpeg' }); return p }
const submit = (uid, name) => review.submit({ auth: { uid }, data: { quarantinePath: upload(uid, name) } })
const reviewPathOf = async (id) => (await adb.doc(`profilePhotoSubmissions/${id}`).get()).data().reviewPath

beforeEach(async () => {
  await h.reset()
  b = fakeBucket()
  review = make()
  await h.seedUsers({ alice: { avatar: '' }, bob: { avatar: '' } })
})
afterAll(() => h.close())

describe('F7: a held photo-review submission keeps its private review image', () => {
  test.each([['approved'], ['rejected']])('Admin decision %s: kept when held, deleted when not', async (decision) => {
    const held = await submit('alice', 'a.jpg')
    const heldPath = await reviewPathOf(held.submissionId)
    await hold(held.submissionId)
    await review.adminReview({ submissionId: held.submissionId, decision, reason: 'Not a clear photo of you' })
    expect(b.files.has(heldPath)).toBe(true)
    expect((await adb.doc(`profilePhotoSubmissions/${held.submissionId}`).get()).data()).toMatchObject({ status: decision, legalHold: true })

    const plain = await submit('bob', 'b.jpg')
    const plainPath = await reviewPathOf(plain.submissionId)
    await review.adminReview({ submissionId: plain.submissionId, decision, reason: 'Not a clear photo of you' })
    expect(b.files.has(plainPath)).toBe(false) // unchanged behaviour
  })
  test('the student withdrawing, or replacing it with a new photo: the held one keeps its image', async () => {
    const first = await submit('alice', 'a.jpg')
    const p1 = await reviewPathOf(first.submissionId)
    await hold(first.submissionId)
    const second = await submit('alice', 'b.jpg') // replaces the pending (held) one
    expect(b.files.has(p1)).toBe(true)
    const p2 = await reviewPathOf(second.submissionId)
    await hold(second.submissionId)
    await review.cancel({ auth: { uid: 'alice' }, data: {} })
    expect(b.files.has(p2)).toBe(true)
    // Not held: withdrawing deletes it, as before.
    const third = await submit('bob', 'c.jpg')
    const p3 = await reviewPathOf(third.submissionId)
    await review.cancel({ auth: { uid: 'bob' }, data: {} })
    expect(b.files.has(p3)).toBe(false)
  })
})

describe('S1: xpLog is private to its owner', () => {
  beforeEach(async () => {
    await adb.doc('xpLog/alice/entries/message_sent_alice_bob_m1').set({ activityType: 'message_sent', dedupeKey: 'message_sent_alice_bob_m1', xpAwarded: 1, createdAt: new Date() })
    await adb.doc('xpLog/alice/entries/save_alice_p9').set({ activityType: 'save', dedupeKey: 'save_alice_p9', xpAwarded: 1, createdAt: new Date() })
  })
  test('another user can neither list nor read someone\'s XP log', async () => {
    await denied(getDocs(collection(as('bob'), 'xpLog/alice/entries')))
    await denied(getDoc(doc(as('bob'), 'xpLog/alice/entries/save_alice_p9')))
  })
  test('the owner still reads their own log (Progress page, badges, streaks)', async () => {
    expect((await getDocs(collection(as('alice'), 'xpLog/alice/entries'))).size).toBe(2)
  })
})

describe('S2: the owner\'s community membership is the owner\'s alone', () => {
  beforeEach(async () => {
    await adb.doc('communities/c1').set({ name: 'Robotics', ownerId: 'alice', admins: ['bob'], moderators: [], membersCount: 3, privacy: 'public', type: 'custom' })
    await adb.doc('communityMembers/c1_alice').set({ communityId: 'c1', uid: 'alice', role: 'owner' })
    await adb.doc('communityMembers/c1_bob').set({ communityId: 'c1', uid: 'bob', role: 'admin' })
    await adb.doc('communityMembers/c1_cy').set({ communityId: 'c1', uid: 'cy', role: 'member' })
  })
  test('an admin can\'t demote or remove the owner', async () => {
    await denied(updateDoc(doc(as('bob'), 'communityMembers/c1_alice'), { role: 'member' }))
    await denied(deleteDoc(doc(as('bob'), 'communityMembers/c1_alice')))
  })
  test('admins still manage ordinary members; the owner still manages everyone, including their own role on a transfer', async () => {
    await ok(updateDoc(doc(as('bob'), 'communityMembers/c1_cy'), { role: 'moderator' }))
    await ok(deleteDoc(doc(as('bob'), 'communityMembers/c1_cy')))
    await ok(updateDoc(doc(as('alice'), 'communityMembers/c1_bob'), { role: 'owner' }))
    await ok(updateDoc(doc(as('alice'), 'communityMembers/c1_alice'), { role: 'admin' }))
  })
  test('a member still leaves on their own; the owner still mutes their own membership', async () => {
    await ok(updateDoc(doc(as('alice'), 'communityMembers/c1_alice'), { muted: true }))
    await adb.doc('communityMembers/c1_cy').set({ communityId: 'c1', uid: 'cy', role: 'member' })
    await ok(deleteDoc(doc(as('cy'), 'communityMembers/c1_cy')))
  })
})

describe('S4: the draft verification sweep claims each record', () => {
  const retention = () => requireFn(path.join(FUNCTIONS, 'retentionDraft.js'))
  test('a record being purged can\'t be held; the claim is cleared once the documents are gone, so the decision can be held later', async () => {
    const DAY = 24 * 60 * 60 * 1000
    await adb.doc('verificationRequests/v1').set({ uid: 'alice', status: 'approved', reviewedAt: new Date(Date.now() - 200 * DAY), documentPath: 'verificationDocuments/alice/id.jpg' })
    await adb.doc('verificationRequests/v1').update({ purgeStartedAtMs: Date.now() })
    await expect(holds().setHold({ adminUid: 'admin-uid', kind: 'verification', recordId: 'v1', hold: true, reason: REASON })).rejects.toMatchObject({ code: 'failed-precondition' })
    const bucket = fakeBucket()
    bucket.files.set('verificationDocuments/alice/id.jpg', { bytes: Buffer.from('x') })
    const r = await retention().makeVerificationDocRetention({ db: adb, bucket, FieldValue }).run({ dryRun: false, confirm: retention().CONFIRM_VERIFICATION })
    expect(r.deletedFiles).toBe(1)
    const after = (await adb.doc('verificationRequests/v1').get()).data()
    expect(after.purgeStartedAtMs).toBeUndefined()
    expect(after.documentsDeletedAt).toBeTruthy()
    await expect(holds().setHold({ adminUid: 'admin-uid', kind: 'verification', recordId: 'v1', hold: true, reason: REASON })).resolves.toMatchObject({ legalHold: true })
  })
})

describe('S5: first-time Admin password setup is create-only', () => {
  test('two simultaneous first-time setups: exactly one wins, the other is told a password is already set', async () => {
    process.env.GCLOUD_PROJECT = 'demo-campinity-rules'
    process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: 'demo-campinity-rules', storageBucket: 'demo-campinity-rules.appspot.com' })
    const fns = requireFn(path.join(FUNCTIONS, 'index.js'))
    const call = (uid, password) => fns.setAdminPassword.run({ data: { password }, auth: { uid }, rawRequest: { headers: {} } })
    const results = await Promise.allSettled([call('alice', 'first-password-1'), call('bob', 'second-password-2')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected')
    expect(lost.reason).toMatchObject({ code: 'failed-precondition' })
    const cfg = (await adb.doc('adminSession/config').get()).data()
    expect(['alice', 'bob']).toContain(cfg.createdByUid)
    await expect(call('mallory', 'third-password-3')).rejects.toMatchObject({ code: 'failed-precondition' })
  })
})
