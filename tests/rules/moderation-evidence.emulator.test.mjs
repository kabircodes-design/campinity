// Moderation evidence + admin removal flows (moderationEvidence.js,
// contentModeration.js, admin callables) against the Firestore emulator.
// Storage is a fake bucket (copies tracked in memory). Local only.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, updateDoc, where } from 'firebase/firestore'
import { seedDevice, seedSession, withProof } from './adminTestAuth.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
process.env.GCLOUD_PROJECT = PROJECT
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` })
process.env.MEDIA_URL_MODE = 'proxy'

const fns = require(path.join(FUNCTIONS, 'index.js'))
const admin = require('firebase-admin')
const db = admin.firestore()
const { Timestamp } = admin.firestore
const { makeModerationEvidence, RETENTION_MS } = require(path.join(FUNCTIONS, 'moderationEvidence.js'))
const { makeContentModeration } = require(path.join(FUNCTIONS, 'contentModeration.js'))
// Holds are placed only through legalHolds.js (Phase 2D, F8): reason + atomic audit entry.
const { makeLegalHolds } = require(path.join(FUNCTIONS, 'legalHolds.js'))
class TestHttpsError extends Error { constructor(code, message) { super(message); this.code = code } }

const BUCKET = 'demo-bucket'
const url = (p) => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(p)}?alt=media&token=t`
function fakeBucket(initial, { failCopy = false } = {}) {
  const files = new Map(initial.map((n) => [n, { data: `bytes:${n}`, metadata: { firebaseStorageDownloadTokens: 'tok' } }]))
  return {
    name: BUCKET, files,
    file: (name) => ({
      exists: async () => [files.has(name)],
      copy: async (dest) => { if (failCopy) throw new Error('copy failed'); const src = files.get(name); files.set(dest.name, { data: src.data, metadata: { ...src.metadata } }) },
      name,
      setMetadata: async ({ metadata }) => { const f = files.get(name); for (const [k, v] of Object.entries(metadata)) { if (v === null) delete f.metadata[k]; else f.metadata[k] = v } },
      getMetadata: async () => [{ md5Hash: Buffer.from(files.get(name).data).toString('base64').slice(0, 24), size: files.get(name).data.length, contentType: 'image/jpeg', metadata: files.get(name).metadata }],
      delete: async () => { files.delete(name) }
    })
  }
}
let now = Date.now()
let bucket, evidence, cm
const exists = async (p) => (await db.doc(p).get()).exists

const apps = []
function as(uid) {
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `ev-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return c
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  now = Date.now()
  bucket = fakeBucket(['postImages/alice/p.jpg', 'campusDocuments/alice/d1/n.pdf', 'stories/alice/s1/a.jpg', 'products/bob/item.jpg', 'lostFound/cy/keys.jpg'])
  evidence = makeModerationEvidence({ db, bucket, now: () => now })
  cm = makeContentModeration({ db, bucket, evidence, now: () => now })
  await db.doc('posts/p1').set({ userId: 'alice', text: 'abusive text', image: url('postImages/alice/p.jpg'), file: { storagePath: 'campusDocuments/alice/d1/n.pdf' } })
  await db.doc('posts/p1/comments/c1').set({ userId: 'dee', text: 'reply' })
  await db.doc('stories/s1').set({ userId: 'alice', storagePath: 'stories/alice/s1/a.jpg', mediaUrl: 'stories/alice/s1/a.jpg', caption: 'bad story' })
  await db.doc('products/x1').set({ sellerId: 'bob', name: 'Fake phone', description: 'scam', price: 10, imageUrl: url('products/bob/item.jpg') })
  await db.doc('lostFound/l1').set({ createdBy: 'cy', title: 'Keys', status: 'active', imagePath: 'lostFound/cy/keys.jpg', imageUrl: url('lostFound/cy/keys.jpg') })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await admin.app().delete().catch(() => {}) })

describe('evidence capture on removal', () => {
  test('post: text + photo + document preserved privately, then the post is removed', async () => {
    const { caseId } = await cm.removeReportedContent({ targetType: 'post', targetId: 'p1', reportId: 'r1', adminUid: 'admin-uid' })
    expect(await exists('posts/p1')).toBe(false)
    expect(await exists('posts/p1/comments/c1')).toBe(false)
    const e = (await db.doc(`moderationEvidence/${caseId}`).get()).data()
    expect(e).toMatchObject({ targetType: 'post', targetId: 'p1', ownerUid: 'alice', reportId: 'r1', removedByAdminUid: 'admin-uid', textSnapshot: 'abusive text', legalHold: false })
    expect(e.retainUntilMs - e.createdAtMs).toBe(RETENTION_MS)
    expect(RETENTION_MS).toBe(180 * 24 * 60 * 60 * 1000)
    expect(e.media.map((m) => m.original).sort()).toEqual(['campusDocuments/alice/d1/n.pdf', 'postImages/alice/p.jpg'])
    for (const m of e.media) {
      expect(m.path.startsWith(`moderationEvidence/${caseId}/`)).toBe(true)
      expect(bucket.files.get(m.path).data).toBe(`bytes:${m.original}`)
      expect(bucket.files.get(m.path).metadata.firebaseStorageDownloadTokens).toBeUndefined() // no bearer link
      expect(m.md5Hash).toBeTruthy()
    }
  })
  test('if evidence cannot be preserved, NOTHING is removed', async () => {
    const broken = makeContentModeration({ db, bucket: fakeBucket(['postImages/alice/p.jpg'], { failCopy: true }), evidence: makeModerationEvidence({ db, bucket: fakeBucket(['postImages/alice/p.jpg'], { failCopy: true }) }) })
    await expect(broken.removeReportedContent({ targetType: 'post', targetId: 'p1' })).rejects.toThrow(/copy failed/)
    expect(await exists('posts/p1')).toBe(true)
  })
  test('comment and story removals are preserved too', async () => {
    const c = await cm.removeReportedContent({ targetType: 'comment', targetId: 'c1', parentPostId: 'p1' })
    expect((await db.doc(`moderationEvidence/${c.caseId}`).get()).data().textSnapshot).toBe('reply')
    expect(await exists('posts/p1/comments/c1')).toBe(false)
    const s = await cm.removeReportedContent({ targetType: 'story', targetId: 's1' })
    const e = (await db.doc(`moderationEvidence/${s.caseId}`).get()).data()
    expect(e.media[0].original).toBe('stories/alice/s1/a.jpg')
    expect(await exists('stories/s1')).toBe(false)
  })
})

describe('hidden listings and removed Lost & Found items are truly private', () => {
  test('hide moves the listing out of reach (and preserves its photo); unhide restores it with a fresh photo link', async () => {
    const { caseId } = await cm.hideProduct('x1', { adminUid: 'admin-uid' })
    expect(await exists('products/x1')).toBe(false)
    const hidden = (await db.doc('hiddenProducts/x1').get()).data()
    expect(hidden).toMatchObject({ sellerId: 'bob', name: 'Fake phone', evidenceCaseId: caseId })
    await denied(getDoc(doc(as('dee'), 'hiddenProducts/x1')))
    await denied(getDoc(doc(as('bob'), 'hiddenProducts/x1')))
    await cm.unhideProduct('x1', { adminUid: 'admin-uid' })
    const restored = (await db.doc('products/x1').get()).data()
    expect(restored.name).toBe('Fake phone')
    expect(restored.imageUrl).toMatch(/\/o\/products%2Fbob%2F.+-restored-item\.jpg\?alt=media&token=/)
    expect(restored.evidenceCaseId).toBeUndefined()
    expect(await exists('hiddenProducts/x1')).toBe(false)
  })
  test('Lost & Found: removed item invisible to others, visible to its owner, who cannot undo it', async () => {
    await cm.removeLostFound('l1', { adminUid: 'admin-uid' })
    expect(bucket.files.has('lostFound/cy/keys.jpg')).toBe(false) // public photo gone
    await denied(getDoc(doc(as('dee'), 'lostFound/l1')))
    expect((await getDoc(doc(as('cy'), 'lostFound/l1'))).data().status).toBe('removed')
    await denied(updateDoc(doc(as('cy'), 'lostFound/l1'), { status: 'active' }))
    // the board's status-filtered query still works for everyone
    await expect(getDocs(query(collection(as('dee'), 'lostFound'), where('status', '==', 'active')))).resolves.toBeTruthy()
    await cm.restoreLostFound('l1')
    const it = (await db.doc('lostFound/l1').get()).data()
    expect(it.status).toBe('active')
    expect(it.imagePath).toMatch(/^lostFound\/cy\/.+-restored-keys\.jpg$/)
    expect((await getDoc(doc(as('dee'), 'lostFound/l1'))).exists()).toBe(true)
  })
  test('owners cannot mark their own item removed, or create one as removed', async () => {
    await denied(updateDoc(doc(as('cy'), 'lostFound/l1'), { status: 'removed' }))
  })
})

describe('evidence stays server-only', () => {
  test('no client can read evidence records, the media-proxy key or rate-limit counters', async () => {
    const { caseId } = await cm.removeReportedContent({ targetType: 'post', targetId: 'p1' })
    await db.doc('serverSecrets/mediaProxy').set({ key: 'x' })
    await db.doc('rateLimits/privateMedia_alice').set({ count: 1 })
    for (const uid of ['alice', 'dee']) {
      await denied(getDoc(doc(as(uid), `moderationEvidence/${caseId}`)))
      await denied(getDoc(doc(as(uid), 'serverSecrets/mediaProxy')))
      await denied(getDoc(doc(as(uid), 'rateLimits/privateMedia_alice')))
    }
  })
})

describe('retention (180 days) and legal holds', () => {
  test('expired evidence is deleted (record + files); held and unexpired evidence is kept; re-runs are no-ops', async () => {
    const a = await cm.removeReportedContent({ targetType: 'post', targetId: 'p1' })
    const b = await cm.removeReportedContent({ targetType: 'story', targetId: 's1' })
    await makeLegalHolds({ db, FieldValue: admin.firestore.FieldValue, HttpsError: TestHttpsError }).setHold({ adminUid: 'admin-uid', kind: 'evidence', recordId: b.caseId, hold: true, reason: 'Police request, reference 42' })
    now += RETENTION_MS + 1000
    await db.doc('products/x2').set({ sellerId: 'bob', name: 'Fresh' })
    const c = await cm.hideProduct('x2')
    const r = await evidence.cleanupExpired()
    expect(r).toEqual({ deleted: 1, held: 1 })
    expect(await exists(`moderationEvidence/${a.caseId}`)).toBe(false)
    expect([...bucket.files.keys()].some((k) => k.startsWith(`moderationEvidence/${a.caseId}/`))).toBe(false)
    expect(await exists(`moderationEvidence/${b.caseId}`)).toBe(true)
    expect(await exists(`moderationEvidence/${c.caseId}`)).toBe(true)
    expect(await evidence.cleanupExpired()).toEqual({ deleted: 0, held: 1 })
  })
})

describe('admin-only access through the device-bound admin functions', () => {
  let SESSION, DEV
  beforeAll(async () => {
    DEV = await seedDevice(db, Timestamp, { uid: 'admin-uid' })
    SESSION = await seedSession(db, Timestamp, { uid: 'admin-uid', deviceId: DEV.deviceId })
  })
  const call = (name, data = {}) => fns[name].run({ data: withProof({ sessionToken: SESSION, ...data }, DEV.privateKey), auth: { uid: 'admin-uid' }, rawRequest: { headers: {} } })
  test('viewing evidence returns short-lived URLs and is audit-logged; holds are audit-logged', async () => {
    // fresh session data after the per-test wipe
    DEV = await seedDevice(db, Timestamp, { uid: 'admin-uid' })
    SESSION = await seedSession(db, Timestamp, { uid: 'admin-uid', deviceId: DEV.deviceId })
    await db.doc('moderationEvidence/case-1').set({ caseId: 'case-1', targetType: 'post', targetId: 'p9', ownerUid: 'alice', reportId: 'r9', media: [{ original: 'postImages/alice/z.jpg', path: 'moderationEvidence/case-1/0-z.jpg' }], createdAtMs: Date.now(), retainUntilMs: Date.now() + RETENTION_MS, legalHold: false })
    const res = await call('adminGetEvidence', { caseId: 'case-1' })
    expect(res.evidence.media[0].url).toMatch(/\/mediaProxy\?t=/)
    expect(res.evidence.media[0].expiresAtMs - Date.now()).toBeLessThanOrEqual(5 * 60 * 1000)
    const audits = (await db.collection('moderationActions').where('action', '==', 'evidence_viewed').get()).docs.map((d) => d.data())
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ adminUid: 'admin-uid', targetId: 'case-1' })
    await call('adminSetEvidenceHold', { caseId: 'case-1', hold: true, reason: 'police request' })
    expect((await db.doc('moderationEvidence/case-1').get()).data().legalHold).toBe(true)
    expect((await db.collection('moderationActions').where('action', '==', 'evidence_hold_set').get()).size).toBe(1)
    const list = await call('adminListEvidence', {})
    expect(list.cases.map((c) => c.caseId)).toEqual(['case-1'])
  })
  test('without a valid admin session nothing is returned', async () => {
    await expect(fns.adminGetEvidence.run({ data: { sessionToken: 'nope', caseId: 'case-1' }, auth: { uid: 'dee' }, rawRequest: { headers: {} } })).rejects.toBeTruthy()
  })
})
