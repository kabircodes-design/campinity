// Launch preparation (phase 1), local only:
//  - Community / Club cover images are NOT pre-approved (launch decision); the
//    safeguard is report → evidence-first takedown → audit log;
//  - DRAFT retention sweeps (photo-review records 90 days, verification
//    documents 180 days) — dry run by default, not scheduled;
//  - reportClientError: server-side scrubbing, rate limit, no user data.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { addDoc, collection, connectFirestoreEmulator, getFirestore, serverTimestamp } from 'firebase/firestore'
import { seedDevice, seedSession, withProof } from './adminTestAuth.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
process.env.GCLOUD_PROJECT = PROJECT
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` })

const fns = require(path.join(FUNCTIONS, 'index.js'))
const admin = require('firebase-admin')
const db = admin.firestore()
const { Timestamp, FieldValue } = admin.firestore
const { makeModerationEvidence } = require(path.join(FUNCTIONS, 'moderationEvidence.js'))
const { makeContentModeration } = require(path.join(FUNCTIONS, 'contentModeration.js'))
const retention = require(path.join(FUNCTIONS, 'retentionDraft.js'))
const { makeClientErrorReporter, sanitizeReport, cleanRoute } = require(path.join(FUNCTIONS, 'clientErrors.js'))
const { makeRateLimiter, LIMITS } = require(path.join(FUNCTIONS, 'rateLimit.js'))

const BUCKET = 'demo-bucket'
const url = (p) => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(p)}?alt=media&token=t`
function fakeBucket(initial) {
  const files = new Map(initial.map((n) => [n, { data: `bytes:${n}`, metadata: {} }]))
  return {
    name: BUCKET, files,
    file: (name) => ({
      name,
      exists: async () => [files.has(name)],
      copy: async (dest) => { const src = files.get(name); files.set(dest.name, { data: src.data, metadata: { ...src.metadata } }) },
      setMetadata: async ({ metadata }) => { const f = files.get(name); Object.assign(f.metadata, metadata) },
      getMetadata: async () => [{ md5Hash: 'x', size: files.get(name).data.length, contentType: 'image/jpeg', metadata: files.get(name).metadata }],
      delete: async () => { if (!files.has(name)) { const e = new Error('No such object'); e.code = 404; throw e } files.delete(name) }
    })
  }
}
const apps = []
function as(uid) {
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `lp-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return c
}
const data = async (p) => (await db.doc(p).get()).data()
const DAY = 24 * 60 * 60 * 1000
let bucket, cm, now

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  now = Date.now()
  bucket = fakeBucket(['communities/c1/cover-1.jpg', 'communityIcons/c1/icon.jpg', 'communities/other/cover-9.jpg'])
  cm = makeContentModeration({ db, bucket, evidence: makeModerationEvidence({ db, bucket, now: () => now }), now: () => now })
  await db.doc('users/ana').set({ displayName: 'Ana', verifiedCampus: true })
  await db.doc('communities/c1').set({ name: 'Robotics', description: 'We build robots', type: 'custom', privacy: 'public', ownerId: 'ana', admins: [], coverImage: url('communities/c1/cover-1.jpg'), icon: url('communityIcons/c1/icon.jpg'), membersCount: 3 })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await admin.app().delete().catch(() => {}) })

describe('cover images: report → evidence-first takedown (no pre-approval)', () => {
  test('any signed-in user can report a community (rules already allow it)', async () => {
    await expect(addDoc(collection(as('bob'), 'reports'), { reporterUid: 'bob', targetType: 'community', targetId: 'c1', targetOwnerUid: 'ana', reason: 'inappropriate', details: 'cover image', status: 'pending', createdAt: serverTimestamp() })).resolves.toBeTruthy()
  })
  test('default takedown removes ONLY the cover: evidence first, then the field and the file; name, description, picture stay', async () => {
    const r = await cm.removeReportedContent({ targetType: 'community', targetId: 'c1', reportId: 'r1', adminUid: 'admin-uid' })
    expect(r).toMatchObject({ removed: true, fields: ['coverImage'] })
    const c = await data('communities/c1')
    expect(c).toMatchObject({ coverImage: '', name: 'Robotics', description: 'We build robots', imagesRemovedCaseId: r.caseId })
    expect(c.icon).toMatch(/communityIcons/)
    expect(bucket.files.has('communities/c1/cover-1.jpg')).toBe(false)
    expect(bucket.files.has('communityIcons/c1/icon.jpg')).toBe(true)
    const e = await data(`moderationEvidence/${r.caseId}`)
    expect(e).toMatchObject({ targetType: 'community', targetId: 'c1', ownerUid: 'ana', reportId: 'r1', textSnapshot: 'Robotics\nWe build robots' })
    expect(e.media).toHaveLength(1)
    expect(bucket.files.has(e.media[0].path)).toBe(true) // private evidence copy kept
  })
  test('cover + profile picture on request; files of other communities are never touched', async () => {
    const r = await cm.removeReportedContent({ targetType: 'community', targetId: 'c1', communityImages: ['coverImage', 'icon'], reportId: 'r2', adminUid: 'admin-uid' })
    expect(r.fields.sort()).toEqual(['coverImage', 'icon'])
    expect(await data('communities/c1')).toMatchObject({ coverImage: '', icon: '' })
    expect(bucket.files.has('communities/other/cover-9.jpg')).toBe(true)
  })
  test('nothing to remove / missing community / bogus field list', async () => {
    await db.doc('communities/c1').update({ coverImage: '' })
    expect(await cm.removeReportedContent({ targetType: 'community', targetId: 'c1' })).toMatchObject({ removed: false, nothingToRemove: true })
    expect(await cm.removeReportedContent({ targetType: 'community', targetId: 'nope' })).toMatchObject({ removed: false })
    await expect(cm.removeCommunityImages({ communityId: 'c1', fields: ['name', 'ownerId'] })).rejects.toThrow(/No community image/)
  })

  describe('Admin callables', () => {
    let DEV, SESSION
    const call = (name, payload = {}) => fns[name].run({ data: withProof({ sessionToken: SESSION, ...payload }, DEV.privateKey), auth: { uid: 'admin-uid' }, rawRequest: { headers: {} } })
    beforeEach(async () => {
      DEV = await seedDevice(db, Timestamp, { uid: 'admin-uid' })
      SESSION = await seedSession(db, Timestamp, { uid: 'admin-uid', deviceId: DEV.deviceId })
      await db.doc('reports/rc').set({ reporterUid: 'bob', targetType: 'community', targetId: 'c1', targetOwnerUid: 'ana', reason: 'inappropriate', status: 'pending', createdAt: Timestamp.now() })
    })
    test('report context shows the community: kind, privacy, cover and picture, owner', async () => {
      const ctx = await call('adminGetReportContext', { reportId: 'rc' })
      expect(ctx.target).toMatchObject({ type: 'community', id: 'c1', exists: true, communityKind: 'community', privacy: 'public', authorUid: 'ana' })
      expect(ctx.target.imageUrl).toMatch(/cover-1/)
      expect(ctx.target.iconUrl).toMatch(/icon/)
    })
    test('an empty image selection is refused', async () => {
      await expect(call('adminModerateContent', { reportId: 'rc', moderationAction: 'content_removed', targetType: 'community', targetId: 'c1', communityImages: ['name'] })).rejects.toMatchObject({ code: 'invalid-argument' })
    })
    test('community without images: "remove" resolves the report and is audit-logged', async () => {
      await db.doc('communities/c1').update({ coverImage: '', icon: '' })
      await call('adminModerateContent', { reportId: 'rc', moderationAction: 'content_removed', targetType: 'community', targetId: 'c1', targetOwnerUid: 'ana' })
      expect(await data('reports/rc')).toMatchObject({ status: 'resolved', moderationAction: 'content_removed' })
      const log = await db.collection('moderationActions').where('targetId', '==', 'c1').get()
      expect(log.size).toBe(1)
    })
  })
})

describe('DRAFT retention: photo-review records 90 days (dry run by default, not scheduled)', () => {
  const sub = (id, status, ageDays, extra = {}) => db.doc(`profilePhotoSubmissions/${id}`).set({
    uid: 'ana', target: 'photo', status, reviewPath: `photoReviews/ana/${id}.jpg`,
    ...(status === 'cancelled' ? { closedAt: Timestamp.fromMillis(now - ageDays * DAY) } : status === 'pending' ? {} : { reviewedAt: Timestamp.fromMillis(now - ageDays * DAY) }),
    ...extra
  })
  beforeEach(async () => {
    await sub('old-rej', 'rejected', 120)
    await sub('old-app', 'approved', 100, { finalPath: 'campusAvatars/ana/live.jpg' })
    await sub('old-can', 'cancelled', 95)
    await sub('new-rej', 'rejected', 30)
    await sub('pending', 'pending', 0, { createdAt: Timestamp.fromMillis(now - 200 * DAY) })
    await sub('held', 'rejected', 300, { legalHold: true })
    await sub('ent', 'rejected', 120, { target: 'communityIcon', entityId: 'c1' })
    await db.doc('profilePhotoStatus/ana_photo').set({ uid: 'ana', status: 'rejected', submissionId: 'old-rej' })
    await db.doc('communities/c1/photoReview/status').set({ status: 'rejected', submissionId: 'ent' })
    bucket.files.set('campusAvatars/ana/live.jpg', { data: 'live', metadata: {} })
    bucket.files.set('photoReviews/ana/old-rej.jpg', { data: 'leftover', metadata: {} })
  })
  const sweep = () => retention.makePhotoReviewRetention({ db, bucket, now: () => now })
  test('dry run: lists exactly the final decisions older than 90 days; changes nothing', async () => {
    const r = await sweep().run()
    expect(r.dryRun).toBe(true)
    expect(r.eligible.map((e) => e.id).sort()).toEqual(['ent', 'old-app', 'old-can', 'old-rej'])
    expect(r.skippedHold).toBe(1)
    expect(r.deleted).toBe(0)
    expect(await data('profilePhotoSubmissions/old-rej')).toBeTruthy()
  })
  test('a real run needs the exact confirmation phrase', async () => {
    await expect(sweep().run({ dryRun: false })).rejects.toThrow(/Refusing to delete/)
    await expect(sweep().run({ dryRun: false, confirm: 'yes' })).rejects.toThrow(/Refusing to delete/)
  })
  test('confirmed run: deletes eligible records + their status docs; never the live picture, pending, recent or held', async () => {
    const r = await sweep().run({ dryRun: false, confirm: retention.CONFIRM_PHOTO })
    expect(r.deleted).toBe(4)
    for (const id of ['old-rej', 'old-app', 'old-can', 'ent']) expect(await data(`profilePhotoSubmissions/${id}`)).toBeUndefined()
    for (const id of ['new-rej', 'pending', 'held']) expect(await data(`profilePhotoSubmissions/${id}`)).toBeTruthy()
    expect(await data('profilePhotoStatus/ana_photo')).toBeUndefined()
    expect(await data('communities/c1/photoReview/status')).toBeUndefined()
    expect(bucket.files.has('campusAvatars/ana/live.jpg')).toBe(true) // the published picture stays
    expect(bucket.files.has('photoReviews/ana/old-rej.jpg')).toBe(false) // leftover private copy removed
  })
})

describe('DRAFT retention: verification documents 180 days (dry run by default, not scheduled)', () => {
  const req = (id, status, ageDays, extra = {}) => db.doc(`verificationRequests/${id}`).set({
    uid: id.split('-')[0], status, collegeId: 'c1', documentPath: `verificationDocuments/${id.split('-')[0]}/${id}/id.jpg`,
    ...(ageDays !== null ? { reviewedAt: Timestamp.fromMillis(now - ageDays * DAY) } : {}), ...extra
  })
  beforeEach(async () => {
    await req('ana-old', 'approved', 200, { idCardUrl: url('studentIds/ana') })
    await req('bob-old', 'rejected', 181)
    await req('cy-new', 'approved', 100)
    await req('dee-pending', 'pending', null)
    await req('eve-held', 'approved', 400, { legalHold: true })
    for (const p of ['verificationDocuments/ana/ana-old/id.jpg', 'studentIds/ana', 'verificationDocuments/bob/bob-old/id.jpg', 'verificationDocuments/cy/cy-new/id.jpg', 'verificationDocuments/eve/eve-held/id.jpg']) bucket.files.set(p, { data: 'doc', metadata: {} })
  })
  const sweep = () => retention.makeVerificationDocRetention({ db, bucket, FieldValue, now: () => now })
  test('dry run: lists decided requests older than 180 days; deletes nothing', async () => {
    const r = await sweep().run()
    expect(r.eligible.map((e) => e.id).sort()).toEqual(['ana-old', 'bob-old'])
    expect(r.skippedHold).toBe(1)
    expect(bucket.files.has('verificationDocuments/ana/ana-old/id.jpg')).toBe(true)
  })
  test('confirmed run: deletes only those files; keeps the decision; idempotent', async () => {
    await expect(sweep().run({ dryRun: false })).rejects.toThrow(/Refusing/)
    const r = await sweep().run({ dryRun: false, confirm: retention.CONFIRM_VERIFICATION })
    expect(r.deletedFiles).toBe(3)
    for (const p of ['verificationDocuments/ana/ana-old/id.jpg', 'studentIds/ana', 'verificationDocuments/bob/bob-old/id.jpg']) expect(bucket.files.has(p)).toBe(false)
    for (const p of ['verificationDocuments/cy/cy-new/id.jpg', 'verificationDocuments/eve/eve-held/id.jpg']) expect(bucket.files.has(p)).toBe(true)
    const a = await data('verificationRequests/ana-old')
    expect(a).toMatchObject({ status: 'approved', collegeId: 'c1', uid: 'ana' })
    expect(a.documentPath).toBeUndefined()
    expect(a.idCardUrl).toBeUndefined()
    expect(a.documentsDeletedAt).toBeTruthy()
    expect((await sweep().run()).alreadyDone).toBe(2)
  })
  test('not wired into any schedule or export', async () => {
    const src = require('node:fs').readFileSync(path.join(FUNCTIONS, 'index.js'), 'utf8')
    expect(src).not.toMatch(/retentionDraft/)
  })
})

describe('reportClientError: server never trusts the client', () => {
  class HttpsError extends Error { constructor(code, m) { super(m); this.code = code } }
  test('re-scrubs every field; only whitelisted fields survive; route ids and usernames removed', () => {
    const r = sanitizeReport({ kind: 'react', name: 'TypeError', message: 'failed for ana@campus.edu token eyJabcdefghij.eyJabcdefghij.sigsigsigsig ?oobCode=XYZ123 call +91 98765 43210', stack: ['at f (https://campinity.app/assets/x.js?v=1:1:2)'], route: '/student/alice', platform: 'android', appVersion: '1.0.0', uid: 'SHOULD-NOT-APPEAR', password: 'hunter2', customData: { email: 'x@y.z' } })
    const json = JSON.stringify(r)
    expect(json).not.toMatch(/ana@campus|eyJabc|XYZ123|98765|SHOULD-NOT-APPEAR|hunter2|x@y\.z|alice/)
    expect(r).toEqual(expect.objectContaining({ kind: 'react', name: 'TypeError', platform: 'android', route: '/student/:id' }))
    expect(Object.keys(r).sort()).toEqual(['appVersion', 'code', 'kind', 'message', 'name', 'platform', 'route', 'stack'])
    expect(cleanRoute('/messages/abc123/info')).toBe('/messages/:id/info')
  })
  test('logs for Error Reporting without any user id; rate-limited; oversize refused', async () => {
    const logs = []
    const rep = makeClientErrorReporter({ HttpsError, limiter: makeRateLimiter({ db, HttpsError }), limits: { clientError: { ...LIMITS.clientError, max: 2 } }, logger: { error: (m, meta) => logs.push([m, meta]) } })
    const req = { auth: { uid: 'ana' }, rawRequest: { ip: '1.2.3.4' }, data: { name: 'Error', message: 'boom', stack: [], route: '/home', platform: 'web', appVersion: '1.0.0' } }
    await rep.handle(req)
    await rep.handle(req)
    await expect(rep.handle(req)).rejects.toMatchObject({ code: 'resource-exhausted' })
    expect(logs).toHaveLength(2)
    expect(logs[0][1]).toMatchObject({ '@type': expect.stringContaining('ReportedErrorEvent'), serviceContext: { service: 'campinity-web', version: '1.0.0' }, clientError: { signedIn: true, route: '/home' } })
    expect(JSON.stringify(logs)).not.toMatch(/ana|1\.2\.3\.4/)
    await expect(rep.handle({ data: { message: 'x'.repeat(9000) } })).rejects.toMatchObject({ code: 'invalid-argument' })
  })
})
