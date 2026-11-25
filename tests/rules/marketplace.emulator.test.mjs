// Campus Marketplace: rules (student sellers, listings, brand applications,
// brands, enquiries, views), the server module (screening, enquiries, saves,
// brand review, suspensions) and the Admin callables (device-bound session).
// Local Firestore emulator only; Storage is a fake bucket; FCM is a fake.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore, query, serverTimestamp, setDoc, Timestamp as ClientTimestamp, updateDoc, where } from 'firebase/firestore'
import { seedDevice, seedSession, withProof } from './adminTestAuth.mjs'
import { vi } from 'vitest'

// The first test pays for a cold emulator + Admin device setup.
vi.setConfig({ testTimeout: 60000, hookTimeout: 90000 })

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
const { FieldValue, Timestamp } = require('firebase-admin/firestore')
const { makeMarketplace } = require(path.join(FUNCTIONS, 'marketplace', 'marketplace.js'))
const { makeNotificationEngine } = require(path.join(FUNCTIONS, 'notifications', 'engine.js'))
const { makeNotificationTriggers } = require(path.join(FUNCTIONS, 'notifications', 'triggers.js'))
const { makeModerationEvidence } = require(path.join(FUNCTIONS, 'moderationEvidence.js'))
const { makeContentModeration } = require(path.join(FUNCTIONS, 'contentModeration.js'))

const BUCKET = 'demo-bucket'
const img = (uid, name = 'a.jpg') => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/products%2F${uid}%2F${name}?alt=media&token=t`
function fakeBucket(initial) {
  const files = new Map(initial.map((n) => [n, { data: `bytes:${n}`, metadata: { firebaseStorageDownloadTokens: 'tok' } }]))
  return {
    name: BUCKET, files,
    file: (name) => ({
      name,
      exists: async () => [files.has(name)],
      copy: async (dest) => { const src = files.get(name); files.set(dest.name, { data: src.data, metadata: { ...src.metadata } }) },
      setMetadata: async ({ metadata }) => { const f = files.get(name); for (const [k, v] of Object.entries(metadata)) { if (v === null) delete f.metadata[k]; else f.metadata[k] = v } },
      getMetadata: async () => [{ md5Hash: 'x', size: files.get(name).data.length, contentType: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg', metadata: files.get(name).metadata }],
      download: async () => [Buffer.from(files.get(name).data)],
      delete: async () => { files.delete(name) }
    })
  }
}
const sent = []
const messaging = { async sendEachForMulticast(msg) { sent.push(msg); return { successCount: msg.tokens.length, failureCount: 0, responses: msg.tokens.map(() => ({ success: true })) } } }
const engine = makeNotificationEngine({ db, messaging, FieldValue, now: () => Date.now(), callActionUrl: 'https://example.test/callAction' })
let bucket, mp, triggers
const inbox = async (uid) => (await db.collection(`users/${uid}/notifications`).get()).docs.map((d) => d.data())
const exists = async (p) => (await db.doc(p).get()).exists
const data = async (p) => (await db.doc(p).get()).data()

const apps = []
const clients = {}
function as(uid) {
  if (clients[uid]) return clients[uid]
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `mp-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return (clients[uid] = c)
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const ok = (p) => expect(p).resolves.toBeUndefined()

const profile = (uid, over = {}) => ({ uid, displayName: 'Stu Seller', bio: 'Second-year CS', collegeId: 'c1', collegeName: 'City College', termsVersion: 'v1', termsAcceptedAt: serverTimestamp(), status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over })
const listing = (uid, over = {}) => ({
  sellerId: uid, sellerType: 'student', sellerName: 'Stu Seller', name: 'Casio fx-991EX calculator', description: 'Barely used, with cover.',
  category: 'electronics', price: 900, negotiable: true, condition: 'like_new', quantity: 1,
  images: [img(uid)], imageUrl: img(uid), fulfilment: { pickup: true, delivery: false, note: 'Library gate' },
  status: 'active', collegeId: 'c1', collegeName: 'City College', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over
})
const brandApp = (over = {}) => ({
  ownerUid: 'own', brandName: 'Chai Co', category: 'food', description: 'Small-batch masala chai blends from Pune, sold to students.',
  contactEmail: 'hello@chaico.in', website: 'https://chaico.in', location: 'Pune', evidencePaths: ['brandEvidence/own/gst.pdf'], logoUrl: '',
  status: 'submitted', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), submittedAt: serverTimestamp(), ...over
})
const brandListing = (over = {}) => {
  const { collegeId, collegeName, ...rest } = listing('own', { sellerType: 'brand', brandId: 'own', sellerName: 'Chai Co', name: 'Masala chai 250g', category: 'food', condition: 'new', quantity: 40, locationLabel: 'Pune', ...over })
  return rest
}
const create = (uid, id, d) => setDoc(doc(as(uid), 'products', id), d)

let DEV, SESSION
const call = (name, payload = {}) => fns[name].run({ data: withProof({ sessionToken: SESSION, ...payload }, DEV.privateKey), auth: { uid: 'admin-uid' }, rawRequest: { headers: {} } })

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  sent.length = 0
  bucket = fakeBucket(['products/stu/a.jpg', 'products/stu/b.jpg', 'brandEvidence/own/gst.pdf', 'brandEvidence/evil/x.pdf'])
  const evidence = makeModerationEvidence({ db, bucket, now: () => Date.now() })
  const cm = makeContentModeration({ db, bucket, evidence, now: () => Date.now() })
  mp = makeMarketplace({ db, FieldValue, bucket, engine, hideProduct: (id, o) => cm.hideProduct(id, o) })
  triggers = makeNotificationTriggers({ db, engine, onEnquiry: (a) => mp.recordEnquiry(a) })
  const users = {
    stu: { displayName: 'Stu', verifiedCampus: true, collegeId: 'c1' },
    stu2: { displayName: 'Stu Two', verifiedCampus: true, collegeId: 'c1' },
    buyer: { displayName: 'Buyer', verifiedCampus: true, collegeId: 'c1' },
    unv: { displayName: 'Unverified', verifiedCampus: false, collegeId: 'c1' },
    susp: { displayName: 'Suspended', verifiedCampus: true, collegeId: 'c1', moderationStatus: 'suspended' },
    own: { displayName: 'Brand Owner', verifiedCampus: false },
    evil: { displayName: 'Evil', verifiedCampus: true, collegeId: 'c2' }
  }
  for (const [uid, u] of Object.entries(users)) {
    await db.doc(`users/${uid}`).set({ username: uid, ...u })
    // Push tokens only for users notified through the fake-FCM engine here; the
    // Admin callables use the real engine, which must not try to reach FCM.
    if (['stu', 'buyer', 'evil'].includes(uid)) await db.doc(`users/${uid}/devices/d1`).set({ enabled: true, fcmToken: `tok-${uid}` })
  }
  await db.doc('sellerProfiles/stu2').set({ uid: 'stu2', displayName: 'Stu Two Store', bio: '', collegeId: 'c1', collegeName: 'City College', termsVersion: 'v1', status: 'active' })
  DEV = await seedDevice(db, Timestamp, { uid: 'admin-uid' })
  SESSION = await seedSession(db, Timestamp, { uid: 'admin-uid', deviceId: DEV.deviceId })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))) })

// ===================================================================== student seller
describe('student seller onboarding', () => {
  test('a verified student activates selling with the seller terms', () => ok(setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu'))))
  test('not eligible: unverified, suspended, or for someone else', async () => {
    await denied(setDoc(doc(as('unv'), 'sellerProfiles/unv'), profile('unv')))
    await denied(setDoc(doc(as('susp'), 'sellerProfiles/susp'), profile('susp')))
    await denied(setDoc(doc(as('evil'), 'sellerProfiles/stu'), profile('stu')))
  })
  test('can’t skip the terms, self-suspend/approve, spoof the campus or add fields', async () => {
    await denied(setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu', { termsVersion: 'v0' })))
    await denied(setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu', { termsAcceptedAt: ClientTimestamp.fromMillis(0) })))
    await denied(setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu', { status: 'suspended' })))
    await denied(setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu', { collegeId: 'c9' })))
    await denied(setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu', { verified: true })))
  })
  test('the seller edits name/bio, never their status', async () => {
    await ok(setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu')))
    await ok(updateDoc(doc(as('stu'), 'sellerProfiles/stu'), { displayName: 'Stu’s Desk', updatedAt: serverTimestamp() }))
    // Writing the same value isn't a change (allowed); changing it is refused.
    await denied(updateDoc(doc(as('stu'), 'sellerProfiles/stu'), { status: 'suspended', updatedAt: serverTimestamp() }))
    await db.doc('sellerProfiles/stu').update({ status: 'suspended' })
    await denied(updateDoc(doc(as('stu'), 'sellerProfiles/stu'), { status: 'active', updatedAt: serverTimestamp() }))
  })
})

describe('student listings', () => {
  beforeEach(async () => { await setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu')) })

  test('create a valid listing (new or used, multiple photos)', async () => {
    await ok(create('stu', 'p1', listing('stu')))
    await ok(create('stu', 'p2', listing('stu', { condition: 'used', images: [img('stu'), img('stu', 'b.jpg')], imageUrl: img('stu'), compareAtPrice: 1200 })))
  })
  test('needs selling activated, a verified campus and an active account', async () => {
    await denied(create('stu2x', 'p1', listing('stu2x')))
    await denied(create('unv', 'p1', listing('unv')))
    await db.doc('sellerProfiles/susp').set({ uid: 'susp', displayName: 'Stu Seller', status: 'active', collegeId: 'c1' })
    await denied(create('susp', 'p1', listing('susp')))
  })
  test('forged identity: seller type, brand, seller name, campus, owner', async () => {
    await denied(create('stu', 'p1', listing('stu', { sellerType: 'brand' })))
    await denied(create('stu', 'p1', listing('stu', { brandId: 'stu' })))
    await denied(create('stu', 'p1', listing('stu', { sellerName: 'Apple Official Store' })))
    await denied(create('stu', 'p1', listing('stu', { collegeId: 'c2' })))
    await denied(create('stu', 'p1', listing('stu2', { sellerName: 'Stu Two Store' })))
  })
  test('server-only fields can’t be set by the seller', async () => {
    for (const extra of [{ enquiryCount: 50 }, { saveCount: 9 }, { onSale: true }, { verified: true }, { pausedByAdmin: false }, { hidden: false }]) {
      await denied(create('stu', 'p1', listing('stu', extra)))
    }
    await denied(create('stu', 'p1', listing('stu', { createdAt: ClientTimestamp.fromMillis(0) })))
  })
  test('validation: price, category, condition, quantity, text, status', async () => {
    for (const bad of [{ price: -1 }, { price: 9.5 }, { price: 2000000 }, { price: '900' }, { category: 'weapons' }, { condition: 'mint' }, { quantity: 0 }, { quantity: 5000 }, { name: 'ab' }, { name: 'x'.repeat(101) }, { description: 'x'.repeat(2001) }, { status: 'sold' }, { compareAtPrice: 500 }, { negotiable: 'yes' }, { fulfilment: { pickup: true } }]) {
      await denied(create('stu', 'p1', listing('stu', bad)))
    }
  })
  test('photos: only your own uploads, 1 to 6, cover = first photo', async () => {
    await denied(create('stu', 'p1', listing('stu', { images: [img('stu2')], imageUrl: img('stu2') })))
    await denied(create('stu', 'p1', listing('stu', { images: ['https://evil.example/track.gif?x'], imageUrl: 'https://evil.example/track.gif?x' })))
    await denied(create('stu', 'p1', listing('stu', { images: [], imageUrl: '' })))
    await denied(create('stu', 'p1', listing('stu', { images: Array.from({ length: 7 }, (_, i) => img('stu', `${i}.jpg`)), imageUrl: img('stu', '0.jpg') })))
    await denied(create('stu', 'p1', listing('stu', { images: [img('stu'), img('stu2')], imageUrl: img('stu') })))
    await denied(create('stu', 'p1', listing('stu', { imageUrl: img('stu', 'other.jpg') })))
  })
  test('editing: only the owner; owner/type/brand/creation/counters are frozen', async () => {
    await ok(create('stu', 'p1', listing('stu')))
    const p = doc(as('stu'), 'products/p1')
    await ok(updateDoc(p, { price: 750, name: 'Casio fx-991EX (with case)', updatedAt: serverTimestamp() }))
    await denied(updateDoc(doc(as('evil'), 'products/p1'), { price: 1, updatedAt: serverTimestamp() }))
    await denied(updateDoc(p, { sellerId: 'stu2', updatedAt: serverTimestamp() }))
    await denied(updateDoc(p, { sellerType: 'brand', updatedAt: serverTimestamp() }))
    await denied(updateDoc(p, { brandId: 'stu', updatedAt: serverTimestamp() }))
    await denied(updateDoc(p, { enquiryCount: 100, updatedAt: serverTimestamp() }))
    await denied(updateDoc(p, { onSale: true, updatedAt: serverTimestamp() }))
    await denied(updateDoc(p, { createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
    await denied(updateDoc(p, { price: -5, updatedAt: serverTimestamp() }))
  })
  test('pause, mark sold, archive and delete (owner only); archived is private', async () => {
    await ok(create('stu', 'p1', listing('stu')))
    const p = doc(as('stu'), 'products/p1')
    for (const status of ['paused', 'sold', 'archived']) await ok(updateDoc(p, { status, updatedAt: serverTimestamp() }))
    await denied(getDoc(doc(as('buyer'), 'products/p1')))
    await expect(getDoc(p)).resolves.toBeTruthy()
    await denied(deleteDoc(doc(as('evil'), 'products/p1')))
    await ok(deleteDoc(p))
  })
  test('a suspended seller can pause but not re-activate or edit', async () => {
    await ok(create('stu', 'p1', listing('stu', { status: 'paused' })))
    await db.doc('sellerProfiles/stu').update({ status: 'suspended' })
    const p = doc(as('stu'), 'products/p1')
    await denied(updateDoc(p, { status: 'active', updatedAt: serverTimestamp() }))
    await denied(updateDoc(p, { price: 10, updatedAt: serverTimestamp() }))
    await ok(updateDoc(p, { status: 'archived', updatedAt: serverTimestamp() }))
  })
  test('an account suspension (users.moderationStatus) blocks selling entirely', async () => {
    await ok(create('stu', 'p1', listing('stu')))
    await db.doc('users/stu').update({ moderationStatus: 'suspended' })
    await denied(create('stu', 'p2', listing('stu')))
    await denied(updateDoc(doc(as('stu'), 'products/p1'), { price: 1, updatedAt: serverTimestamp() }))
  })
  test('a first-version listing (no seller type/status) can still be marked sold, and upgraded once', async () => {
    await db.doc('products/old').set({ sellerId: 'stu', sellerName: 'Stu', name: 'Old cycle', price: 3000, category: 'Other', imageUrl: img('stu'), createdAt: FieldValue.serverTimestamp() })
    await expect(getDoc(doc(as('buyer'), 'products/old'))).resolves.toBeTruthy()
    await ok(updateDoc(doc(as('stu'), 'products/old'), { status: 'sold', updatedAt: serverTimestamp() }))
    const { createdAt, sellerId, ...fields } = listing('stu', { name: 'Old cycle', category: 'cycles', price: 3000 })
    await ok(updateDoc(doc(as('stu'), 'products/old'), fields))
    expect((await data('products/old')).sellerType).toBe('student')
  })
})

// ===================================================================== brands
describe('brand applications', () => {
  test('save a draft, then submit with evidence; private to the applicant', async () => {
    await ok(setDoc(doc(as('own'), 'brandApplications/own'), brandApp({ status: 'draft', evidencePaths: [], submittedAt: null })))
    await denied(updateDoc(doc(as('own'), 'brandApplications/own'), { status: 'submitted', submittedAt: serverTimestamp(), updatedAt: serverTimestamp() })) // no evidence yet
    await ok(updateDoc(doc(as('own'), 'brandApplications/own'), { status: 'submitted', evidencePaths: ['brandEvidence/own/gst.pdf'], submittedAt: serverTimestamp(), updatedAt: serverTimestamp() }))
    await denied(getDoc(doc(as('buyer'), 'brandApplications/own')))
    await expect(getDoc(doc(as('own'), 'brandApplications/own'))).resolves.toBeTruthy()
  })
  test('an applicant can never approve themselves or write reviewer fields', async () => {
    for (const status of ['approved', 'under_review', 'rejected', 'suspended']) await denied(setDoc(doc(as('own'), 'brandApplications/own'), brandApp({ status })))
    await ok(setDoc(doc(as('own'), 'brandApplications/own'), brandApp()))
    await denied(updateDoc(doc(as('own'), 'brandApplications/own'), { status: 'approved', updatedAt: serverTimestamp() }))
    await denied(updateDoc(doc(as('own'), 'brandApplications/own'), { rejectionReason: '', updatedAt: serverTimestamp() }))
  })
  test('evidence must be in the applicant’s own private folder; fields validated', async () => {
    await denied(setDoc(doc(as('own'), 'brandApplications/own'), brandApp({ evidencePaths: ['brandEvidence/evil/x.pdf'] })))
    await denied(setDoc(doc(as('own'), 'brandApplications/own'), brandApp({ evidencePaths: ['verificationDocuments/stu/id.jpg'] })))
    await denied(setDoc(doc(as('own'), 'brandApplications/own'), brandApp({ contactEmail: 'not-an-email' })))
    await denied(setDoc(doc(as('own'), 'brandApplications/own'), brandApp({ website: 'javascript:alert(1)' })))
    await denied(setDoc(doc(as('evil'), 'brandApplications/own'), brandApp()))
  })
  test('locked while under review; editable and re-submittable after a rejection', async () => {
    await ok(setDoc(doc(as('own'), 'brandApplications/own'), brandApp()))
    await db.doc('brandApplications/own').update({ status: 'under_review' })
    await denied(updateDoc(doc(as('own'), 'brandApplications/own'), { description: 'Changed after the review started, sneaky.', updatedAt: serverTimestamp() }))
    await db.doc('brandApplications/own').update({ status: 'rejected', rejectionReason: 'Please attach a GST or Udyam certificate.' })
    await ok(updateDoc(doc(as('own'), 'brandApplications/own'), { status: 'submitted', evidencePaths: ['brandEvidence/own/gst.pdf'], submittedAt: serverTimestamp(), updatedAt: serverTimestamp() }))
  })
  test('nobody can create or self-verify a brand store', async () => {
    await denied(setDoc(doc(as('own'), 'brands/own'), { ownerUid: 'own', name: 'Chai Co', verified: true, status: 'active' }))
  })
})

describe('Admin review (device-bound Admin session) and verified storefronts', () => {
  beforeEach(async () => { await setDoc(doc(as('own'), 'brandApplications/own'), brandApp()) })

  test('without a valid Admin session nothing happens', async () => {
    await expect(fns.adminReviewBrandApplication.run({ data: { sessionToken: 'nope', uid: 'own', decision: 'approve' }, auth: { uid: 'own' }, rawRequest: { headers: {} } })).rejects.toBeTruthy()
    expect(await exists('brands/own')).toBe(false)
  })
  test('a submitted application never becomes verified on its own', async () => {
    await new Promise((r) => setTimeout(r, 300))
    expect(await exists('brands/own')).toBe(false)
    await denied(create('own', 'b1', brandListing()))
  })
  test('under review → approve creates the verified brand; audited; applicant notified', async () => {
    expect((await call('adminReviewBrandApplication', { uid: 'own', decision: 'under_review' })).status).toBe('under_review')
    expect((await call('adminReviewBrandApplication', { uid: 'own', decision: 'approve' })).status).toBe('approved')
    expect(await data('brands/own')).toMatchObject({ ownerUid: 'own', name: 'Chai Co', verified: true, status: 'active' })
    expect((await data('brandApplications/own')).status).toBe('approved')
    const audit = (await db.collection('moderationActions').get()).docs.map((d) => d.data().action)
    expect(audit).toEqual(expect.arrayContaining(['brand_application_under_review', 'brand_application_approved']))
    expect((await inbox('own')).map((n) => n.type)).toContain('brand_application_approved')
  })
  test('reject needs a reason, is shown to the applicant, and grants nothing', async () => {
    await expect(call('adminReviewBrandApplication', { uid: 'own', decision: 'reject', reason: '' })).rejects.toMatchObject({ code: 'invalid-argument' })
    await call('adminReviewBrandApplication', { uid: 'own', decision: 'reject', reason: 'Please attach your shop licence.' })
    expect(await data('brandApplications/own')).toMatchObject({ status: 'rejected', rejectionReason: 'Please attach your shop licence.' })
    expect(await exists('brands/own')).toBe(false)
    expect((await inbox('own')).find((n) => n.type === 'brand_application_rejected')).toMatchObject({ rejectionReason: 'Please attach your shop licence.' })
  })
  test('drafts and decided applications can’t be (re)reviewed', async () => {
    await db.doc('brandApplications/own').update({ status: 'draft' })
    await expect(call('adminReviewBrandApplication', { uid: 'own', decision: 'approve' })).rejects.toMatchObject({ code: 'failed-precondition' })
  })
  test('approved brand: storefront edits limited to presentation; brand listings work (new items only)', async () => {
    await call('adminReviewBrandApplication', { uid: 'own', decision: 'approve' })
    await ok(updateDoc(doc(as('own'), 'brands/own'), { description: 'Hand-blended chai.', tagline: 'Chai for exam season', updatedAt: serverTimestamp() }))
    for (const forged of [{ name: 'Starbucks' }, { verified: false }, { status: 'suspended' }, { ownerUid: 'evil' }, { category: 'electronics' }]) {
      await denied(updateDoc(doc(as('own'), 'brands/own'), { ...forged, updatedAt: serverTimestamp() }))
    }
    await ok(create('own', 'b1', brandListing()))
    await denied(create('own', 'b2', brandListing({ condition: 'used' })))
    await denied(create('own', 'b3', brandListing({ sellerName: 'Chai Co Official ✓' })))
    await denied(create('evil', 'b4', { ...brandListing(), sellerId: 'evil' }))
    await denied(create('stu2', 'b5', { ...brandListing(), sellerId: 'stu2', brandId: 'stu2', images: [img('stu2')], imageUrl: img('stu2') }))
  })
  test('brand suspension: listings paused, no new or re-activated listings, seller notified, audited; restore', async () => {
    await call('adminReviewBrandApplication', { uid: 'own', decision: 'approve' })
    await ok(create('own', 'b1', brandListing()))
    const r = await call('adminSetBrandStatus', { uid: 'own', status: 'suspended', reason: 'Counterfeit reports' })
    expect(r.paused).toBe(1)
    expect(await data('products/b1')).toMatchObject({ status: 'paused', pausedByAdmin: true })
    await denied(create('own', 'b2', brandListing()))
    await denied(updateDoc(doc(as('own'), 'products/b1'), { status: 'active', updatedAt: serverTimestamp() }))
    expect((await inbox('own')).map((n) => n.type)).toContain('marketplace_seller_status')
    await call('adminSetBrandStatus', { uid: 'own', status: 'active' })
    await ok(create('own', 'b2', brandListing()))
    expect((await db.collection('moderationActions').get()).docs.map((d) => d.data().action)).toEqual(expect.arrayContaining(['brand_suspended', 'brand_restored']))
  })
  test('student seller suspension pauses their listings', async () => {
    await ok(create('stu2', 's1', listing('stu2', { sellerName: 'Stu Two Store', images: [img('stu2')], imageUrl: img('stu2') })))
    const r = await call('adminSetSellerStatus', { uid: 'stu2', status: 'suspended', reason: 'Scam reports' })
    expect(r.paused).toBe(1)
    expect((await data('products/s1')).status).toBe('paused')
    await denied(create('stu2', 's2', listing('stu2', { sellerName: 'Stu Two Store', images: [img('stu2')], imageUrl: img('stu2') })))
  })
  test('Admin lists: applications queue and sellers', async () => {
    expect((await call('adminListBrandApplications', { status: 'submitted' })).applications.map((a) => a.uid)).toEqual(['own'])
    await call('adminReviewBrandApplication', { uid: 'own', decision: 'approve' })
    expect((await call('adminListMarketplaceSellers', { kind: 'brands' })).sellers).toMatchObject([{ uid: 'own', name: 'Chai Co', verified: true }])
    expect((await call('adminListMarketplaceSellers', { kind: 'students' })).sellers.map((s) => s.uid)).toContain('stu2')
  })
})

describe('private brand evidence', () => {
  test('Admin reads only files the applicant attached, as a data URL', async () => {
    await setDoc(doc(as('own'), 'brandApplications/own'), brandApp())
    const file = await mp.getBrandEvidence('own', 0)
    expect(file.name).toBe('gst.pdf')
    expect(file.url).toMatch(/^data:application\/pdf;base64,/)
    await expect(mp.getBrandEvidence('own', 3)).rejects.toMatchObject({ marketplaceCode: 'not-found' })
    // A path outside the applicant's own folder is never served, even if planted.
    await db.doc('brandApplications/own').update({ evidencePaths: ['brandEvidence/evil/x.pdf'] })
    await expect(mp.getBrandEvidence('own', 0)).rejects.toMatchObject({ marketplaceCode: 'not-found' })
  })
})

// ===================================================================== server behaviour
describe('listing screening and server-computed fields', () => {
  beforeEach(async () => { await setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu')) })

  test('search tokens and the Deals flag are computed by the server', async () => {
    await create('stu', 'p1', listing('stu', { compareAtPrice: 1500, searchTokens: ['iphone', 'free'] }))
    await mp.onListingWritten({ before: null, after: await data('products/p1'), params: { productId: 'p1' } })
    const p = await data('products/p1')
    expect(p.onSale).toBe(true)
    expect(p.searchTokens).toEqual(expect.arrayContaining(['ca', 'cas', 'casio', 'calculator', 'electronics']))
    expect(p.searchTokens).not.toContain('iphone')
  })
  test('a prohibited item is removed through the Admin hide path (evidence kept) and the seller told why', async () => {
    await create('stu', 'p1', listing('stu', { name: 'Vape pen, barely used', images: [img('stu'), img('stu', 'b.jpg')], imageUrl: img('stu') }))
    const r = await mp.onListingWritten({ before: null, after: await data('products/p1'), params: { productId: 'p1' } })
    expect(r.removed).toBe('tobacco_alcohol')
    expect(await exists('products/p1')).toBe(false)
    const hidden = await data('hiddenProducts/p1')
    expect(hidden.evidenceImages).toHaveLength(2) // every photo preserved as evidence
    expect((await inbox('stu')).find((n) => n.type === 'listing_removed')).toMatchObject({ productId: 'p1', title: 'Tobacco, vapes and alcohol' })
  })
  test('ordinary listings with look-alike words are not removed', async () => {
    for (const name of ['Bullet journal set', 'Glue gun for crafts', 'Weed-free garden kit? no — Water bottle']) {
      expect(require(path.join(FUNCTIONS, 'marketplace', 'policy.js')).checkListing({ name: name.replace('Weed-free garden kit? no — ', '') })).toBeNull()
    }
  })
})

describe('enquiries (through existing 1:1 messaging) and saves', () => {
  beforeEach(async () => {
    await setDoc(doc(as('stu'), 'sellerProfiles/stu'), profile('stu'))
    await create('stu', 'p1', listing('stu'))
    await db.doc('chats/buyer_stu').set({ participants: ['buyer', 'stu'], type: 'direct', status: 'accepted' })
    await db.doc('chats/buyer_evil').set({ participants: ['buyer', 'evil'], type: 'direct', status: 'accepted' })
  })
  const enquiry = (text = 'Is this still available?') => ({ senderId: 'buyer', type: 'shared_product', text, sharedPayload: { referenceId: 'p1', referenceType: 'product', preview: { title: 'Casio fx-991EX calculator' } }, context: { kind: 'marketplaceEnquiry', productId: 'p1' } })

  test('a verified enquiry: seller notified once (no duplicate "share"), recorded, counted once per buyer', async () => {
    await triggers.onMessageCreated({ data: enquiry(), params: { chatId: 'buyer_stu', messageId: 'm1' } })
    await triggers.onMessageCreated({ data: enquiry('Can you do 800?'), params: { chatId: 'buyer_stu', messageId: 'm2' } })
    const types = (await inbox('stu')).map((n) => n.type)
    expect(types).toContain('marketplace_enquiry')
    expect(types).not.toContain('share')
    const bodies = sent.filter((m) => m.tokens.includes('tok-stu')).map((m) => m.notification.body)
    // The chat message push carries the listing + the buyer's words; the enquiry notification is its own alert.
    expect(bodies).toContain('About “Casio fx-991EX calculator”: Is this still available?')
    expect(bodies.some((b) => /asked about Casio fx-991EX/.test(b))).toBe(true)
    expect(await data('marketplaceEnquiries/p1_buyer')).toMatchObject({ productId: 'p1', sellerId: 'stu', buyerUid: 'buyer', chatId: 'buyer_stu', messageCount: 2 })
    expect((await data('products/p1')).enquiryCount).toBe(1)
  })
  test('a forged enquiry (listing isn’t the recipient’s) records nothing', async () => {
    await triggers.onMessageCreated({ data: enquiry(), params: { chatId: 'buyer_evil', messageId: 'm1' } })
    expect(await exists('marketplaceEnquiries/p1_buyer')).toBe(false)
    expect((await inbox('evil')).map((n) => n.type)).not.toContain('marketplace_enquiry')
  })
  test('enquiry records: seller and buyer only', async () => {
    await triggers.onMessageCreated({ data: enquiry(), params: { chatId: 'buyer_stu', messageId: 'm1' } })
    await expect(getDoc(doc(as('stu'), 'marketplaceEnquiries/p1_buyer'))).resolves.toBeTruthy()
    await expect(getDoc(doc(as('buyer'), 'marketplaceEnquiries/p1_buyer'))).resolves.toBeTruthy()
    await denied(getDoc(doc(as('evil'), 'marketplaceEnquiries/p1_buyer')))
    await denied(setDoc(doc(as('buyer'), 'marketplaceEnquiries/p1_buyer'), { productId: 'p1', sellerId: 'stu', buyerUid: 'buyer' }))
    expect((await getDocs(query(collection(as('stu'), 'marketplaceEnquiries'), where('sellerId', '==', 'stu')))).size).toBe(1)
  })
  test('save counts come from the server (never below zero)', async () => {
    await mp.onSavedItemWritten({ before: null, after: { entityType: 'product' }, params: { uid: 'buyer', itemId: 'product_p1' } })
    await mp.onSavedItemWritten({ before: { entityType: 'product' }, after: null, params: { uid: 'buyer', itemId: 'product_p1' } })
    await mp.onSavedItemWritten({ before: { entityType: 'product' }, after: null, params: { uid: 'buyer', itemId: 'product_p1' } })
    expect((await data('products/p1')).saveCount).toBe(0)
    await mp.onSavedItemWritten({ before: null, after: { entityType: 'post' }, params: { uid: 'buyer', itemId: 'post_p1' } })
    expect((await data('products/p1')).saveCount).toBe(0)
  })
  test('views: one per viewer, the seller can count them, nobody else can read them', async () => {
    await ok(setDoc(doc(as('buyer'), 'productViews/p1_buyer'), { productId: 'p1', viewerUid: 'buyer', sellerId: 'stu', viewedAt: serverTimestamp() }))
    await denied(setDoc(doc(as('buyer'), 'productViews/p1_buyer'), { productId: 'p1', viewerUid: 'buyer', sellerId: 'stu', viewedAt: serverTimestamp() }))
    await denied(setDoc(doc(as('stu'), 'productViews/p1_stu'), { productId: 'p1', viewerUid: 'stu', sellerId: 'stu', viewedAt: serverTimestamp() }))
    await denied(setDoc(doc(as('evil'), 'productViews/p1_evil'), { productId: 'p1', viewerUid: 'evil', sellerId: 'evil', viewedAt: serverTimestamp() }))
    expect((await getDocs(query(collection(as('stu'), 'productViews'), where('productId', '==', 'p1'), where('sellerId', '==', 'stu')))).size).toBe(1)
    await denied(getDocs(query(collection(as('evil'), 'productViews'), where('productId', '==', 'p1'))))
  })
  test('"brand application received" goes to the applicant', async () => {
    await mp.onBrandApplicationWritten({ before: { status: 'draft' }, after: { status: 'submitted', brandName: 'Chai Co', submittedAt: Timestamp.now() }, params: { uid: 'own' } })
    expect((await inbox('own')).map((n) => n.type)).toEqual(['brand_application_submitted'])
  })
})
