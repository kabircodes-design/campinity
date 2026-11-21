// Story viewer privacy: who viewed a story is visible only to the story's
// owner and to the viewer themselves. Local Firestore emulator only.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, serverTimestamp, setDoc, where } from 'firebase/firestore'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '..', '..', 'functions', 'functions', 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const adminApp = admin.initializeApp({ projectId: PROJECT }, 'story-privacy-seed')
const adb = adminApp.firestore()

const apps = []
function clientFor(uid) {
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `sp-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return c
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
let alice, bob, cy

beforeAll(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  await adb.doc('stories/s1').set({ userId: 'alice', visibility: 'public' })
  await adb.doc('stories/s2').set({ userId: 'alice', visibility: 'public' })
  await adb.doc('stories/s1_bob').set({ userId: 'cy', visibility: 'public' }) // decoy id
  await adb.doc('storyViews/s1_bob').set({ storyId: 's1', viewerUid: 'bob', storyOwnerUid: 'alice' })
  await adb.doc('storyViews/s1_cy').set({ storyId: 's1', viewerUid: 'cy', storyOwnerUid: 'alice' })
  await adb.doc('storyViews/s2_bob').set({ storyId: 's2', viewerUid: 'bob' }) // written by an older app build
  alice = clientFor('alice'); bob = clientFor('bob'); cy = clientFor('cy')
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() })

describe('reading viewer information', () => {
  test("the story's owner sees who viewed it", async () => {
    const snap = await getDocs(query(collection(alice, 'storyViews'), where('storyId', '==', 's1'), where('storyOwnerUid', '==', 'alice')))
    expect(snap.docs.map((d) => d.data().viewerUid).sort()).toEqual(['bob', 'cy'])
  })
  test('a viewer can read their own view records ("seen" state)', async () => {
    const snap = await getDocs(query(collection(bob, 'storyViews'), where('viewerUid', '==', 'bob')))
    expect(snap.docs.map((d) => d.id).sort()).toEqual(['s1_bob', 's2_bob'])
  })
  test('another user cannot read a view record', () => denied(getDoc(doc(cy, 'storyViews/s1_bob'))))
  test("another user cannot list a story's viewers", () =>
    denied(getDocs(query(collection(cy, 'storyViews'), where('storyId', '==', 's1')))))
  test("another user cannot list the owner's viewers by naming the owner", () =>
    denied(getDocs(query(collection(cy, 'storyViews'), where('storyOwnerUid', '==', 'alice')))))
  test("another user cannot list what someone else has viewed", () =>
    denied(getDocs(query(collection(cy, 'storyViews'), where('viewerUid', '==', 'bob')))))
  test('nobody can list the whole collection', () => denied(getDocs(collection(alice, 'storyViews'))))
  test('signed-out access is denied', async () => {
    const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, 'sp-anon')
    apps.push(a)
    const anon = getFirestore(a)
    connectFirestoreEmulator(anon, '127.0.0.1', PORT)
    await denied(getDoc(doc(anon, 'storyViews/s1_bob')))
  })
  test('old-format views (no owner field) stay private to the viewer', () => denied(getDoc(doc(alice, 'storyViews/s2_bob'))))
})

describe('recording a view', () => {
  const view = (storyId, viewerUid, extra = {}) => ({ storyId, viewerUid, viewedAt: serverTimestamp(), ...extra })
  test('a viewer records a view with the real story owner', async () => {
    await expect(setDoc(doc(cy, 'storyViews/s2_cy'), view('s2', 'cy', { storyOwnerUid: 'alice' }))).resolves.toBeUndefined()
  })
  test('cannot point storyOwnerUid at someone who does not own the story', () =>
    denied(setDoc(doc(bob, 'storyViews/s1_bob2'), view('s1', 'bob', { storyOwnerUid: 'bob' }))))
  test('cannot record a view as someone else', () =>
    denied(setDoc(doc(cy, 'storyViews/s2_bob'), view('s2', 'bob', { storyOwnerUid: 'alice' }))))
  test('the document id must be {storyId}_{viewerUid}', () =>
    denied(setDoc(doc(bob, 'storyViews/anything'), view('s2', 'bob', { storyOwnerUid: 'alice' }))))
  test('no extra fields', () =>
    denied(setDoc(doc(bob, 'storyViews/s2_bob_x'), view('s2', 'bob', { storyOwnerUid: 'alice', note: 'x' }))))
  test('views cannot be edited or deleted by clients', () =>
    denied(setDoc(doc(bob, 'storyViews/s1_bob'), view('s1', 'bob', { storyOwnerUid: 'alice' }))))
})
