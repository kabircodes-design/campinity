// Story likes: private likers, server-maintained count. Local emulator only.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { makeStoryLikeCounter } = require(path.join(FUNCTIONS, 'storyLikeCounter.js'))
const adminApp = admin.initializeApp({ projectId: PROJECT }, 'story-likes-test')
const adb = adminApp.firestore()
const counter = makeStoryLikeCounter({ db: adb })

const apps = []
const clients = {}
function as(uid) {
  if (clients[uid]) return clients[uid]
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `sl-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return (clients[uid] = c)
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const ok = (p) => expect(p).resolves.toBeUndefined()
const like = (uid, storyId, owner = 'alice') => setDoc(doc(as(uid), 'storyLikes', `${storyId}_${uid}`), { storyId, uid, storyOwnerUid: owner, createdAt: serverTimestamp() })
const count = async (id) => (await adb.doc(`stories/${id}`).get()).data().likesCount

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  await adb.doc('stories/pub').set({ userId: 'alice', visibility: 'public', likesCount: 0 })
  await adb.doc('stories/cf').set({ userId: 'alice', visibility: 'closeFriends', likesCount: 0 })
  await adb.doc('users/alice/closeFriends/cy').set({ uid: 'cy' })
  await adb.doc('storyLikes/pub_bob').set({ storyId: 'pub', uid: 'bob', storyOwnerUid: 'alice' })
  await adb.doc('storyLikes/pub_old').set({ storyId: 'pub', uid: 'old' }) // older app build: no owner field
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() })

describe('who liked a story is private', () => {
  test('the story owner sees who liked it', async () => {
    const snap = await getDocs(query(collection(as('alice'), 'storyLikes'), where('storyId', '==', 'pub'), where('storyOwnerUid', '==', 'alice')))
    expect(snap.docs.map((d) => d.data().uid)).toEqual(['bob'])
  })
  test('the person who liked sees their own like', () => expect(getDoc(doc(as('bob'), 'storyLikes/pub_bob'))).resolves.toBeTruthy())
  test('anyone else cannot read a like, or list likes of a story', async () => {
    await denied(getDoc(doc(as('cy'), 'storyLikes/pub_bob')))
    await denied(getDocs(query(collection(as('cy'), 'storyLikes'), where('storyId', '==', 'pub'))))
    await denied(getDocs(query(collection(as('cy'), 'storyLikes'), where('storyOwnerUid', '==', 'alice'))))
    await denied(getDocs(query(collection(as('cy'), 'storyLikes'), where('uid', '==', 'bob'))))
  })
  test('the non-owner still sees the count on the story', async () => {
    await counter.recount('pub')
    expect((await getDoc(doc(as('cy'), 'stories/pub'))).data().likesCount).toBe(2)
  })
})

describe('liking', () => {
  test('one like per person per story: a second like is refused', async () => {
    await ok(like('cy', 'pub'))
    await denied(like('cy', 'pub'))
  })
  test('cannot like as someone else, under a forged id, or with extra fields', async () => {
    await denied(setDoc(doc(as('cy'), 'storyLikes/pub_bob2'), { storyId: 'pub', uid: 'bob', createdAt: serverTimestamp() }))
    await denied(setDoc(doc(as('cy'), 'storyLikes/anything'), { storyId: 'pub', uid: 'cy', createdAt: serverTimestamp() }))
    await denied(setDoc(doc(as('cy'), 'storyLikes/pub_cy'), { storyId: 'pub', uid: 'cy', likesCount: 99, createdAt: serverTimestamp() }))
  })
  test('cannot point storyOwnerUid at someone else', () => denied(like('cy', 'pub', 'cy')))
  test('can only like a story you can see (close friends)', async () => {
    await ok(like('cy', 'cf'))
    await denied(like('bob', 'cf'))
  })
  test('cannot like a story that does not exist', () => denied(like('cy', 'nope')))
  test('only the liker can unlike', async () => {
    await denied(deleteDoc(doc(as('cy'), 'storyLikes/pub_bob')))
    await ok(deleteDoc(doc(as('bob'), 'storyLikes/pub_bob')))
  })
})

describe('server-maintained count', () => {
  test('the owner cannot edit likesCount; a new story must start at 0', async () => {
    await denied(updateDoc(doc(as('alice'), 'stories/pub'), { likesCount: 1000 }))
    await ok(updateDoc(doc(as('alice'), 'stories/pub'), { caption: 'edited' }))
    await denied(setDoc(doc(as('alice'), 'stories/new1'), { userId: 'alice', visibility: 'public', likesCount: 50 }))
    await ok(setDoc(doc(as('alice'), 'stories/new2'), { userId: 'alice', visibility: 'public' }))
  })
  test('recount matches the real likes after likes and unlikes', async () => {
    await like('cy', 'pub')
    await counter.recount('pub')
    expect(await count('pub')).toBe(3)
    await deleteDoc(doc(as('bob'), 'storyLikes/pub_bob'))
    await counter.recount('pub')
    expect(await count('pub')).toBe(2)
  })
  test('idempotent: duplicated / retried events give the same count', async () => {
    const ev = { time: new Date().toISOString(), data: { before: { exists: false }, after: { exists: true, data: () => ({ storyId: 'pub' }) } } }
    await counter.onLikeWritten(ev)
    await counter.onLikeWritten(ev)
    await counter.onLikeWritten(ev)
    expect(await count('pub')).toBe(2)
  })
  test('concurrent recounts converge on the true count', async () => {
    await Promise.all([like('cy', 'pub'), adb.doc('storyLikes/pub_dee').set({ storyId: 'pub', uid: 'dee' })])
    await Promise.all(Array.from({ length: 5 }, () => counter.recount('pub')))
    expect(await count('pub')).toBe(4)
  })
  test('an unlike event (only "before" data) recounts the right story', async () => {
    await adb.doc('storyLikes/pub_bob').delete()
    await counter.onLikeWritten({ data: { before: { exists: true, data: () => ({ storyId: 'pub' }) }, after: { exists: false } } })
    expect(await count('pub')).toBe(1)
  })
  test('a deleted story is not recreated; stale events are ignored', async () => {
    await adb.doc('stories/pub').delete()
    expect(await counter.recount('pub')).toBeNull()
    expect((await adb.doc('stories/pub').get()).exists).toBe(false)
    const stale = { time: new Date(Date.now() - 2 * 86400000).toISOString(), data: { after: { exists: true, data: () => ({ storyId: 'cf' }) } } }
    expect(await counter.onLikeWritten(stale)).toBeNull()
  })
})

describe('blocks on stories (both directions, public included)', () => {
  test('a blocked user cannot open or like a public story; unblock restores', async () => {
    await adb.doc('users/alice/blockedUsers/dee').set({ blockedUid: 'dee' })
    await denied(getDoc(doc(as('dee'), 'stories/pub')))
    await denied(like('dee', 'pub'))
    await adb.doc('users/alice/blockedUsers/dee').delete()
    await expect(getDoc(doc(as('dee'), 'stories/pub'))).resolves.toBeTruthy()
  })
  test('blocking the story owner works the same way', async () => {
    await adb.doc('users/dee/blockedUsers/alice').set({ blockedUid: 'alice' })
    await denied(getDoc(doc(as('dee'), 'stories/pub')))
  })
  test('the owner always reads their own story', () => expect(getDoc(doc(as('alice'), 'stories/pub'))).resolves.toBeTruthy())
})
