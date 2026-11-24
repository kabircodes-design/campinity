// deleteMyAccount — server-side, resumable account deletion, against the
// Firestore emulator (demo project). Storage and Auth are fakes that record
// what would be deleted; the Firestore side is real.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { addDoc, collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, serverTimestamp } from 'firebase/firestore'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { FieldValue, Timestamp } = require('firebase-admin/firestore')
const { makeAccountDeletion } = require(path.join(FUNCTIONS, 'accountDeletion.js'))
const app = admin.initializeApp({ projectId: PROJECT }, 'account-deletion-test')
const db = app.firestore()

class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details } }
const apps = []
function clientFor(uid) {
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `del-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return c
}

// Fake Storage bucket: a flat list of object names.
function fakeBucket(names, { failOnce = false } = {}) {
  const files = new Set(names)
  const deleted = []
  let failed = false
  return {
    files, deleted,
    async getFiles({ prefix }) {
      if (failOnce && !failed) { failed = true; throw new Error('storage temporarily unavailable') }
      return [[...files].filter((n) => n.startsWith(prefix)).map((name) => ({ name, delete: async () => { files.delete(name); deleted.push(name) } }))]
    }
  }
}
function fakeAuth({ failOnce = false } = {}) {
  const deleted = []
  let failed = false
  return {
    deleted,
    async deleteUser(uid) { if (failOnce && !failed) { failed = true; throw new Error('auth backend unavailable') } deleted.push(uid) },
    async getUser(uid) { if (deleted.includes(uid)) { const e = new Error('no user record'); e.code = 'auth/user-not-found'; throw e } return { uid } }
  }
}
const engine = (bucket, auth, now) => makeAccountDeletion({ db, bucket, auth, FieldValue, HttpsError, ...(now ? { now } : {}) })
const freshAuth = (uid) => ({ auth: { uid, token: { auth_time: Math.floor(Date.now() / 1000) - 30 } }, data: {} })
const exists = async (p) => (await db.doc(p).get()).exists
const ids = async (q) => (await q.get()).docs.map((d) => d.ref.path).sort()
const ts = Timestamp.now()

async function seedWorld() {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  const w = []
  const set = (p, d) => w.push(db.doc(p).set(d))
  for (const u of ['alice', 'bob', 'cy']) set(`users/${u}`, { displayName: u, followersCount: 1, followingCount: 1, profileCompleted: true })
  set('users/bob/notifications/n1', { type: 'like', fromUid: 'alice' })
  set('users/bob/blockedUsers/zed', { blockedUid: 'zed' })
  set('users/bob/private/account', { email: 'bob@example.test' })
  set('users/alice/notifications/n-from-bob', { type: 'follow', fromUid: 'bob' }) // other person's inbox: kept
  set('usernames/bob_d', { uid: 'bob' })
  set('usernames/bob_old', { uid: 'bob' })
  // posts, comments, likes
  set('posts/bob-p1', { userId: 'bob', visibility: 'public', text: 'mine', likedBy: ['alice'], likesCount: 1, commentsCount: 1 })
  set('posts/bob-p1/comments/c-alice', { userId: 'alice', text: 'on bob post' })
  set('posts/alice-p1', { userId: 'alice', visibility: 'public', text: 'hers', likedBy: ['bob', 'cy'], likesCount: 2, commentsCount: 2 })
  set('posts/alice-p1/comments/c-bob', { userId: 'bob', text: 'bob on alice post' })
  set('posts/alice-p1/comments/c-cy', { userId: 'cy', text: 'cy on alice post' })
  // follows
  set('follows/bob_alice', { followerId: 'bob', followingId: 'alice' })
  set('follows/alice_bob', { followerId: 'alice', followingId: 'bob' })
  set('follows/bob_ghost', { followerId: 'bob', followingId: 'ghost' }) // followed account already gone
  // stories
  set('stories/bob-s1', { userId: 'bob', mediaUrl: 'x' })
  set('storyViews/bob-s1_alice', { storyId: 'bob-s1', viewerUid: 'alice' })
  set('storyLikes/bob-s1_alice', { storyId: 'bob-s1', uid: 'alice' })
  set('stories/alice-s1', { userId: 'alice' })
  set('storyViews/alice-s1_bob', { storyId: 'alice-s1', viewerUid: 'bob' })
  set('storyLikes/alice-s1_bob', { storyId: 'alice-s1', uid: 'bob' })
  set('storyViews/alice-s1_cy', { storyId: 'alice-s1', viewerUid: 'cy' })
  // listings, saved
  set('products/bob-prod', { sellerId: 'bob', name: 'calc' })
  set('products/alice-prod', { sellerId: 'alice', name: 'book' })
  set('lostFound/bob-lf', { createdBy: 'bob', title: 'keys' })
  set('savedItems/bob/items/i1', { itemId: 'alice-p1' })
  set('savedCollections/bob/collections/c1', { name: 'study' })
  // activity
  set('radarLocations/bob', { lat: 19.2, lng: 72.8, geohash: 'te7u', updatedAt: ts })
  set('presence/bob', { lastActiveAt: ts })
  set('userProgress/bob', { xp: 10 })
  set('userBadges/bob/earned/b1', { id: 'b1' })
  set('xpLog/bob/entries/e1', { xp: 5 })
  set('verificationRequests/vr1', { uid: 'bob', documentPath: 'verificationDocuments/bob/vr1/id.jpg' })
  set('emailVerificationTokens/t1', { uid: 'bob' })
  set('calls/call1', { callerUid: 'bob', calleeUid: 'alice', status: 'ended' })
  set('calls/call1/callerCandidates/x', { c: 1 })
  set('reports/r-by-bob', { reporterUid: 'bob', targetType: 'post', targetId: 'alice-p1', reason: 'spam' })
  set('reports/r-about-bob', { reporterUid: 'alice', targetType: 'user', targetId: 'bob', reason: 'abuse' })
  set('moderationActions/m1', { action: 'warn', targetUid: 'bob' })
  // chats
  set('chats/alice_bob', { type: 'direct', participants: ['alice', 'bob'], status: 'accepted', lastSenderId: 'bob', lastMessage: 'bob last words' })
  set('chats/alice_bob/messages/a1', { senderId: 'alice', text: 'hi bob' })
  set('chats/alice_bob/messages/b1', { senderId: 'bob', text: 'hi alice' })
  set('chats/alice_bob/typing/bob', { typing: false })
  set('chats/bob_cy', { type: 'direct', participants: ['bob', 'cy'], status: 'pending', requestedBy: 'bob' })
  set('chats/bob_cy/messages/b2', { senderId: 'bob', text: 'request from bob' })
  set('chats/alice_cy_req', { type: 'direct', participants: ['bob', 'zed'], status: 'pending', requestedBy: 'zed' })
  set('chats/alice_cy_req/messages/z1', { senderId: 'zed', text: 'request to bob' })
  set('chats/ghost_bob', { type: 'direct', participants: ['ghost', 'bob'], status: 'accepted', deletedParticipants: ['ghost'] })
  set('chats/ghost_bob/messages/g1', { senderId: 'ghost', text: 'old' })
  set('chats/grp', { type: 'group', participants: ['bob', 'alice', 'cy'], admins: ['bob'], createdBy: 'bob', groupAvatar: 'https://firebasestorage.googleapis.com/v0/b/x/o/' + encodeURIComponent('chatMedia/grp/bob/1-group-avatar-a.png') + '?alt=media' })
  set('chats/grp/messages/m1', { senderId: 'bob', text: 'bob in group' })
  set('chats/grp/messages/m2', { senderId: 'cy', text: 'cy in group' })
  set('chats/solo-grp', { type: 'group', participants: ['bob'], admins: ['bob'] })
  set('chats/solo-grp/messages/s1', { senderId: 'bob', text: 'alone' })
  set('groupCalls/gc1', { chatId: 'grp', hostUid: 'alice', participantUids: ['bob', 'alice', 'cy'], status: 'ended' })
  set('groupCalls/gc1/participants/bob', { state: 'joined' })
  // communities
  set('communities/bob-club', { ownerId: 'bob', admins: ['bob', 'alice'], moderators: [], membersCount: 2, handle: 'bobclub' })
  set('communityMembers/bob-club_bob', { communityId: 'bob-club', uid: 'bob' })
  set('communityMembers/bob-club_alice', { communityId: 'bob-club', uid: 'alice' })
  set('communities/bob-solo', { ownerId: 'bob', admins: ['bob'], moderators: [], membersCount: 1, handle: 'bobsolo' })
  set('communityMembers/bob-solo_bob', { communityId: 'bob-solo', uid: 'bob' })
  set('communityHandles/bobsolo', { uid: 'bob', communityId: 'bob-solo' })
  set('communities/alice-club', { ownerId: 'alice', admins: ['alice'], moderators: ['bob'], membersCount: 2 })
  set('communityMembers/alice-club_bob', { communityId: 'alice-club', uid: 'bob' })
  set('communityMembers/alice-club_alice', { communityId: 'alice-club', uid: 'alice' })
  set('communityRequests/req1', { communityId: 'x', uid: 'bob' })
  await Promise.all(w)
}
const bobFiles = () => [
  'profileImages/bob', 'campusAvatars/bob/a.png', 'quarantine/profilePhotos/bob/q.png', 'verificationDocuments/bob/vr1/id.jpg',
  'achievementCertificates/bob/s1/c.pdf', 'postImages/bob/p.jpg', 'postDocuments/bob/d.pdf', 'campusDocuments/bob/x/n.pdf',
  'products/bob/p.jpg', 'lostFound/bob/k.jpg', 'stories/bob/s.jpg',
  'chatMedia/alice_bob/bob/photo.jpg', 'chatMedia/grp/bob/1-group-avatar-a.png', 'chatMedia/grp/bob/voice.webm',
  'chatMedia/alice_bob/alice/hers.jpg', 'profileImages/alice', 'communities/bob-solo/cover.jpg'
]

beforeEach(seedWorld)
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await app.delete() })

describe('deleteMyAccount — deletion policy', () => {
  test('removes Bob\'s own data, preserves other people\'s history, and finishes', async () => {
    const bucket = fakeBucket(bobFiles())
    const auth = fakeAuth()
    const res = await engine(bucket, auth).handle(freshAuth('bob'))
    expect(res.ok).toBe(true)

    // own data gone
    for (const p of ['users/bob', 'users/bob/notifications/n1', 'users/bob/private/account', 'usernames/bob_d', 'usernames/bob_old', 'posts/bob-p1', 'posts/bob-p1/comments/c-alice',
      'posts/alice-p1/comments/c-bob', 'follows/bob_alice', 'follows/alice_bob', 'follows/bob_ghost', 'stories/bob-s1', 'storyViews/bob-s1_alice', 'storyLikes/bob-s1_alice',
      'storyViews/alice-s1_bob', 'storyLikes/alice-s1_bob', 'products/bob-prod', 'lostFound/bob-lf', 'savedItems/bob/items/i1', 'savedCollections/bob/collections/c1',
      'radarLocations/bob', 'presence/bob', 'userProgress/bob', 'userBadges/bob/earned/b1', 'xpLog/bob/entries/e1', 'verificationRequests/vr1', 'emailVerificationTokens/t1',
      'calls/call1', 'calls/call1/callerCandidates/x', 'communityRequests/req1', 'groupCalls/gc1/participants/bob']) {
      expect(await exists(p), p).toBe(false)
    }
    expect(auth.deleted).toEqual(['bob'])

    // other people's things untouched; counters corrected; no ghost profile recreated
    for (const p of ['users/alice', 'users/cy', 'posts/alice-p1', 'posts/alice-p1/comments/c-cy', 'products/alice-prod', 'stories/alice-s1', 'storyViews/alice-s1_cy', 'users/alice/notifications/n-from-bob', 'moderationActions/m1']) {
      expect(await exists(p), p).toBe(true)
    }
    expect(await exists('users/ghost')).toBe(false)
    const alicePost = (await db.doc('posts/alice-p1').get()).data()
    expect(alicePost).toMatchObject({ likedBy: ['cy'], likesCount: 1, commentsCount: 1 })
    expect((await db.doc('users/alice').get()).data()).toMatchObject({ followersCount: 0, followingCount: 0 })

    // reports: kept, reporter de-identified
    expect((await db.doc('reports/r-by-bob').get()).data()).toMatchObject({ reporterUid: null, reporterDeleted: true, reason: 'spam' })
    expect((await db.doc('reports/r-about-bob').get()).data()).toMatchObject({ reporterUid: 'alice', targetId: 'bob' })

    // 1:1 chat: Bob's messages gone, Alice's kept, chat marked, preview cleared
    expect(await ids(db.collection('chats/alice_bob/messages'))).toEqual(['chats/alice_bob/messages/a1'])
    expect((await db.doc('chats/alice_bob').get()).data()).toMatchObject({ participants: ['alice', 'bob'], deletedParticipants: ['bob'], lastMessage: '' })
    expect(await exists('chats/alice_bob/typing/bob')).toBe(false)
    // request Bob sent (never accepted): removed; request sent TO Bob: kept for the sender
    expect(await exists('chats/bob_cy')).toBe(false)
    expect(await exists('chats/bob_cy/messages/b2')).toBe(false)
    expect(await exists('chats/alice_cy_req/messages/z1')).toBe(true)
    // chat where the other side had already deleted: removed entirely
    expect(await exists('chats/ghost_bob')).toBe(false)
    expect(await exists('chats/ghost_bob/messages/g1')).toBe(false)
    // group: Bob leaves, admin handed to a remaining member, others' messages kept
    expect((await db.doc('chats/grp').get()).data()).toMatchObject({ participants: ['alice', 'cy'], admins: ['alice'] })
    expect(await ids(db.collection('chats/grp/messages'))).toEqual(['chats/grp/messages/m2'])
    expect(await exists('chats/solo-grp')).toBe(false)
    expect((await db.doc('groupCalls/gc1').get()).data().participantUids).toEqual(['alice', 'cy'])

    // communities
    expect((await db.doc('communities/bob-club').get()).data()).toMatchObject({ ownerId: 'alice', admins: ['alice'], membersCount: 1 })
    expect(await exists('communityMembers/bob-club_bob')).toBe(false)
    expect(await exists('communities/bob-solo')).toBe(false)
    expect(await exists('communityHandles/bobsolo')).toBe(false)
    expect((await db.doc('communities/alice-club').get()).data()).toMatchObject({ ownerId: 'alice', moderators: [], membersCount: 1 })

    // files: all of Bob's, except the group photo still in use; nobody else's
    expect([...bucket.files].sort()).toEqual(['chatMedia/alice_bob/alice/hers.jpg', 'chatMedia/grp/bob/1-group-avatar-a.png', 'profileImages/alice'])

    // job record: completed, no personal data
    const job = (await db.doc('accountDeletions/bob').get()).data()
    expect(job).toMatchObject({ uid: 'bob', status: 'completed', attempts: 1 })
    expect(job.completedSteps).toEqual(['chats', 'posts', 'follows', 'stories', 'listings', 'communities', 'activity', 'files', 'profile', 'auth'])
    expect(JSON.stringify(job)).not.toMatch(/bob@example|hi alice|calc/)
  })

  test('counters that are already 0 or missing never go negative', async () => {
    await db.doc('users/alice').set({ displayName: 'alice', profileCompleted: true }) // no followersCount/followingCount
    await db.doc('posts/alice-p1').update({ likesCount: 0, commentsCount: 0 })
    await engine(fakeBucket([]), fakeAuth()).handle(freshAuth('bob'))
    const alice = (await db.doc('users/alice').get()).data()
    expect(alice.followersCount ?? 0).toBeGreaterThanOrEqual(0)
    expect(alice.followingCount ?? 0).toBeGreaterThanOrEqual(0)
    expect(alice.profileCompleted).toBe(true)
    const post = (await db.doc('posts/alice-p1').get()).data()
    expect(post).toMatchObject({ likesCount: 0, commentsCount: 0, likedBy: ['cy'] })
  })

  test('a second call after completion is a no-op', async () => {
    const e = engine(fakeBucket([]), fakeAuth())
    await e.handle(freshAuth('bob'))
    expect(await e.handle(freshAuth('bob'))).toEqual({ ok: true, alreadyCompleted: true })
  })
  test('a "completed" record is not trusted while the sign-in account still exists: it runs again', async () => {
    await db.doc('accountDeletions/bob').set({ uid: 'bob', status: 'completed', completedSteps: [] })
    const auth = fakeAuth() // bob still exists here
    const res = await engine(fakeBucket([]), auth).handle(freshAuth('bob'))
    expect(res.alreadyCompleted).toBeUndefined()
    expect(auth.deleted).toEqual(['bob'])
    expect((await db.doc('users/bob').get()).exists).toBe(false)
  })
})

describe('deleteMyAccount — failures and retries', () => {
  test('a failed step is recorded, the person stays signed in, and a retry finishes the job', async () => {
    const auth = fakeAuth()
    const e1 = engine(fakeBucket(bobFiles(), { failOnce: true }), auth)
    const err = await e1.handle(freshAuth('bob')).catch((x) => x)
    expect(err.code).toBe('internal')
    expect(err.details).toMatchObject({ step: 'chats', retryable: true })
    const failed = (await db.doc('accountDeletions/bob').get()).data()
    expect(failed).toMatchObject({ status: 'failed', lastError: { step: 'chats' } })
    expect(auth.deleted).toEqual([]) // Auth untouched: Bob can sign in and retry
    expect(await exists('users/bob')).toBe(true)

    const res = await e1.handle(freshAuth('bob')) // same fake bucket, now healthy
    expect(res.ok).toBe(true)
    expect((await db.doc('accountDeletions/bob').get()).data()).toMatchObject({ status: 'completed', attempts: 2, lastError: null })
    expect(await exists('users/bob')).toBe(false)
    expect(auth.deleted).toEqual(['bob'])
  })

  test('failure at the very last step (Auth) leaves data deleted and is retryable', async () => {
    const auth = fakeAuth({ failOnce: true })
    const e = engine(fakeBucket(bobFiles()), auth)
    const err = await e.handle(freshAuth('bob')).catch((x) => x)
    expect(err.details).toMatchObject({ step: 'auth' })
    expect(await exists('users/bob')).toBe(false)
    expect((await e.handle(freshAuth('bob'))).ok).toBe(true)
    expect(auth.deleted).toEqual(['bob'])
  })

  test('new content created between a failed attempt and the retry is also removed', async () => {
    const e = engine(fakeBucket(bobFiles(), { failOnce: true }), fakeAuth())
    await e.handle(freshAuth('bob')).catch(() => {})
    await db.doc('posts/bob-late').set({ userId: 'bob', visibility: 'public' })
    await e.handle(freshAuth('bob'))
    expect(await exists('posts/bob-late')).toBe(false)
  })

  test('two overlapping runs cannot both proceed', async () => {
    await db.doc('accountDeletions/bob').set({ uid: 'bob', status: 'running', leaseUntilMs: Date.now() + 60000, attempts: 1 })
    const err = await engine(fakeBucket([]), fakeAuth()).handle(freshAuth('bob')).catch((x) => x)
    expect(err.code).toBe('aborted')
    expect(await exists('users/bob')).toBe(true)
  })

  test('an expired lease (crashed run) can be taken over', async () => {
    await db.doc('accountDeletions/bob').set({ uid: 'bob', status: 'running', leaseUntilMs: Date.now() - 1000, attempts: 1 })
    expect((await engine(fakeBucket([]), fakeAuth()).handle(freshAuth('bob'))).ok).toBe(true)
  })
})

describe('deleteMyAccount — who may call it', () => {
  test('requires a signed-in caller', async () => {
    const err = await engine(fakeBucket([]), fakeAuth()).handle({ auth: null, data: {} }).catch((x) => x)
    expect(err.code).toBe('unauthenticated')
  })
  test('requires a sign-in within the last 5 minutes', async () => {
    const stale = { auth: { uid: 'bob', token: { auth_time: Math.floor(Date.now() / 1000) - 3600 } }, data: {} }
    const err = await engine(fakeBucket([]), fakeAuth()).handle(stale).catch((x) => x)
    expect(err.code).toBe('failed-precondition')
    expect(await exists('users/bob')).toBe(true)
  })
  test('always deletes the CALLER — the request body cannot name someone else', async () => {
    await engine(fakeBucket([]), fakeAuth()).handle({ ...freshAuth('bob'), data: { uid: 'alice' } })
    expect(await exists('users/alice')).toBe(true)
    expect(await exists('users/bob')).toBe(false)
  })
})

describe('rules after deletion', () => {
  test('the remaining participant keeps the history but cannot send to a deleted account', async () => {
    await engine(fakeBucket([]), fakeAuth()).run('bob')
    const alice = clientFor('alice')
    expect((await getDocs(collection(alice, 'chats/alice_bob/messages'))).size).toBe(1)
    await expect(addDoc(collection(alice, 'chats/alice_bob/messages'), { senderId: 'alice', text: 'still there?', createdAt: serverTimestamp() }))
      .rejects.toMatchObject({ code: 'permission-denied' })
  })
  test('normal chats still accept messages', async () => {
    await db.doc('chats/alice_cy').set({ type: 'direct', participants: ['alice', 'cy'], status: 'accepted' })
    await expect(addDoc(collection(clientFor('alice'), 'chats/alice_cy/messages'), { senderId: 'alice', text: 'hi', createdAt: serverTimestamp() })).resolves.toBeTruthy()
  })
  test('deletion job records: owner-read only, never client-writable', async () => {
    await db.doc('accountDeletions/bob').set({ uid: 'bob', status: 'failed' })
    expect((await getDoc(doc(clientFor('bob'), 'accountDeletions/bob'))).exists()).toBe(true)
    await expect(getDoc(doc(clientFor('alice'), 'accountDeletions/bob'))).rejects.toMatchObject({ code: 'permission-denied' })
  })
})
