// Phase 2E — F16: close-friends stories.
// The "who added me" collection-group query (profileService.getCloseFriendsOfMe)
// was refused by the rules on every branch, so close-friends stories never
// reached anyone. The new recursive read rule allows ONLY entries naming the
// caller; everything else stays refused. Blocking removes the blocked user
// from the blocker's list (onBlockCreatedCloseFriends).
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import {
  collection, collectionGroup, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore,
  limit, query, setDoc, serverTimestamp, Timestamp as CTimestamp, where
} from 'firebase/firestore'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const app = admin.initializeApp({ projectId: PROJECT }, 'phase2e-close-friends')
const db = app.firestore()
const { Timestamp } = require('firebase-admin/firestore')
const { makeBlockEffects } = require(path.join(FUNCTIONS, 'blockEffects.js'))

const apps = []
function as(uid) {
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `cf-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return c
}
const iAddedMe = (c, uid) => getDocs(query(collectionGroup(c, 'closeFriends'), where('uid', '==', uid), limit(50)))
const ownersOf = (snap) => snap.docs.map((d) => d.ref.parent.parent.id).sort()
const future = () => Timestamp.fromMillis(Date.now() + 60 * 60 * 1000)

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  for (const u of ['ana', 'bob', 'cy', 'dee']) await db.doc(`users/${u}`).set({ displayName: u })
  // ana and cy both list bob as a close friend; dee lists cy.
  await db.doc('users/ana/closeFriends/bob').set({ uid: 'bob', addedAt: Timestamp.now() })
  await db.doc('users/cy/closeFriends/bob').set({ uid: 'bob', addedAt: Timestamp.now() })
  await db.doc('users/dee/closeFriends/cy').set({ uid: 'cy', addedAt: Timestamp.now() })
  await db.doc('stories/s-ana-cf').set({ userId: 'ana', visibility: 'closeFriends', likesCount: 0, expiresAt: future() })
  await db.doc('stories/s-ana-pub').set({ userId: 'ana', visibility: 'public', likesCount: 0, expiresAt: future() })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await app.delete() })

describe('the "who added me" query (collection group)', () => {
  test('a close friend finds exactly the lists that name them', async () => {
    expect(ownersOf(await iAddedMe(as('bob'), 'bob'))).toEqual(['ana', 'cy'])
    expect(ownersOf(await iAddedMe(as('cy'), 'cy'))).toEqual(['dee'])
    expect((await iAddedMe(as('ana'), 'ana')).size).toBe(0)
  })
  test('nobody can query for someone else, or without the filter, or signed out', async () => {
    await expect(iAddedMe(as('cy'), 'bob')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(getDocs(query(collectionGroup(as('bob'), 'closeFriends'), limit(50)))).rejects.toMatchObject({ code: 'permission-denied' })
    const anon = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `cf-anon-${apps.length}`)
    apps.push(anon)
    const ac = getFirestore(anon)
    connectFirestoreEmulator(ac, '127.0.0.1', PORT)
    await expect(iAddedMe(ac, 'bob')).rejects.toMatchObject({ code: 'permission-denied' })
  })
  test('a list owner\'s whole list stays private: others can\'t list it or read other entries', async () => {
    await expect(getDocs(collection(as('bob'), 'users/ana/closeFriends'))).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(getDoc(doc(as('cy'), 'users/ana/closeFriends/bob'))).rejects.toMatchObject({ code: 'permission-denied' })
    expect((await getDoc(doc(as('bob'), 'users/ana/closeFriends/bob'))).exists()).toBe(true) // the named friend (unchanged)
    expect((await getDocs(collection(as('ana'), 'users/ana/closeFriends'))).size).toBe(1) // the owner (unchanged)
  })
  test('a removed close friend no longer finds the list', async () => {
    await deleteDoc(doc(as('ana'), 'users/ana/closeFriends/bob'))
    expect(ownersOf(await iAddedMe(as('bob'), 'bob'))).toEqual(['cy'])
  })
  test('writes are owner-only and the entry must name the friend its id says', async () => {
    await expect(setDoc(doc(as('bob'), 'users/ana/closeFriends/cy'), { uid: 'cy', addedAt: serverTimestamp() })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(setDoc(doc(as('ana'), 'users/ana/closeFriends/dee'), { uid: 'cy', addedAt: serverTimestamp() })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(setDoc(doc(as('ana'), 'users/ana/closeFriends/ana'), { uid: 'ana', addedAt: serverTimestamp() })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(setDoc(doc(as('ana'), 'users/ana/closeFriends/dee'), { uid: 'dee', addedAt: serverTimestamp(), note: 'x' })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(setDoc(doc(as('ana'), 'users/ana/closeFriends/dee'), { uid: 'dee', addedAt: serverTimestamp() })).resolves.toBeUndefined()
    await expect(setDoc(doc(as('ana'), 'users/ana/closeFriends/dee'), { uid: 'dee', addedAt: serverTimestamp() }, { merge: true })).rejects.toMatchObject({ code: 'permission-denied' }) // no updates
  })
})

describe('end to end: close-friends stories (storyService flow)', () => {
  const cfStories = (c, owners) => getDocs(query(collection(c, 'stories'), where('userId', 'in', owners), where('visibility', '==', 'closeFriends'), where('expiresAt', '>', CTimestamp.now())))
  test('a close friend sees the story; someone not on the list can\'t', async () => {
    const owners = ownersOf(await iAddedMe(as('bob'), 'bob'))
    expect((await cfStories(as('bob'), owners)).docs.map((d) => d.id)).toEqual(['s-ana-cf'])
    await expect(cfStories(as('cy'), ['ana'])).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(getDoc(doc(as('cy'), 'stories/s-ana-cf'))).rejects.toMatchObject({ code: 'permission-denied' })
  })
  test('after a block (either direction) the story is refused even while the entry still exists', async () => {
    await db.doc('users/ana/blockedUsers/bob').set({ blockedUid: 'bob' })
    await expect(getDoc(doc(as('bob'), 'stories/s-ana-cf'))).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(cfStories(as('bob'), ['ana'])).rejects.toMatchObject({ code: 'permission-denied' })
    await db.doc('users/ana/blockedUsers/bob').delete()
    await db.doc('users/bob/blockedUsers/ana').set({ blockedUid: 'ana' })
    await expect(getDoc(doc(as('bob'), 'stories/s-ana-cf'))).rejects.toMatchObject({ code: 'permission-denied' })
  })
})

describe('blocking removes the blocked user from the blocker\'s close-friends list (no leak of list membership)', () => {
  test('onBlockCreated deletes users/{blocker}/closeFriends/{blocked}; other lists are untouched', async () => {
    const r = await makeBlockEffects({ db }).onBlockCreated({ params: { uid: 'ana', blockedUid: 'bob' } })
    expect(r).toEqual({ removed: 1 })
    expect((await db.doc('users/ana/closeFriends/bob').get()).exists).toBe(false)
    expect((await db.doc('users/cy/closeFriends/bob').get()).exists).toBe(true)
    expect(ownersOf(await iAddedMe(as('bob'), 'bob'))).toEqual(['cy'])
    // idempotent; nothing to do for a non-friend or a self-block
    expect(await makeBlockEffects({ db }).onBlockCreated({ params: { uid: 'ana', blockedUid: 'bob' } })).toEqual({ removed: 0 })
    expect(await makeBlockEffects({ db }).onBlockCreated({ params: { uid: 'ana', blockedUid: 'ana' } })).toEqual({ removed: 0 })
  })
})
