// Phase 1 security remediation — regression tests for the three P0 findings of
// docs/AUDIT_REPORT_2026-11-26.md, against the REAL firestore.rules in the
// Firestore emulator (plus the real server modules where the fix lives there):
//
//   P0-2  Block bypass: group invitations, multi-person "direct" chats, calls
//   P0-3  Forged notifications: likes, comment likes, pins, badges, level/streak
//   P0-4  Followers-only stories through specially formed follow records
//
// Every "exploit:" test reproduces an abuse path that was confirmed on the
// emulator during the audit and must now be refused. Every "legit:" test is a
// control for the normal app behaviour that must keep working.
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import {
  addDoc, arrayRemove, arrayUnion, collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs,
  getFirestore, increment, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch
} from 'firebase/firestore'

vi.setConfig({ testTimeout: 60000, hookTimeout: 90000 })

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { FieldValue, Timestamp } = require('firebase-admin/firestore')
const adminApp = admin.initializeApp({ projectId: PROJECT }, 'phase1-security')
const adb = adminApp.firestore()

class HttpsError extends Error { constructor(code, message) { super(message); this.code = code } }
// The new server module (P0-2). Loaded lazily so the rules reproductions run
// even before it exists.
const groupChats = () => require(path.join(FUNCTIONS, 'groupChats.js')).makeGroupChats({ db: adb, FieldValue, HttpsError })
const { makePrivateMedia } = require(path.join(FUNCTIONS, 'privateMedia.js'))

const apps = []
const clients = {}
function as(uid) {
  if (clients[uid]) return clients[uid]
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `p1-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return (clients[uid] = c)
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const ok = (p) => expect(p).resolves.not.toThrow()
const NOW = Date.now()
const live = Timestamp.fromMillis(NOW + 3600_000)

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  const users = { alice: {}, bob: {}, priya: {}, rohan: {}, cy: {}, unver: { verifiedCampus: false }, susp: { moderationStatus: 'suspended' } }
  for (const [u, extra] of Object.entries(users)) await adb.doc(`users/${u}`).set({ displayName: u, verifiedCampus: true, profileCompleted: true, ...extra })
  // Priya has blocked Bob.
  await adb.doc('users/priya/blockedUsers/bob').set({ blockedUid: 'bob' })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() })

const directChat = (a, b, extra = {}) => ({ participants: [a, b], status: 'accepted', requestedBy: null, pendingMessageCount: 0, pinnedBy: [], mutedBy: [], archivedBy: [], lastMessage: '', lastMessageAt: serverTimestamp(), lastSenderId: null, readBy: [a, b], createdAt: serverTimestamp(), ...extra })
const groupDoc = (creator, participants, extra = {}) => ({ type: 'group', participants, admins: [creator], createdBy: creator, groupName: 'Study', groupAvatar: '', pinnedBy: [], mutedBy: [], archivedBy: [], lastMessage: '', lastMessageAt: serverTimestamp(), lastSenderId: null, readBy: participants, status: 'accepted', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra })
// Admin-SDK seeding needs the Admin timestamp sentinel, not the client one.
const seededGroup = (creator, participants, extra = {}) => groupDoc(creator, participants, { lastMessageAt: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), ...extra })
const msg = (uid, text = 'hi') => ({ senderId: uid, text, type: 'text', read: false, edited: false, editedAt: null, deletedFor: [], reactions: {}, createdAt: serverTimestamp() })

// =============================================================================
// P0-2 — block bypass
// =============================================================================
describe('P0-2 block bypass — direct chats', () => {
  test('exploit: a "direct" chat with three participants (incl. someone who blocked the creator) is refused', () =>
    denied(setDoc(doc(as('bob'), 'chats/bob_alice'), directChat('bob', 'alice', { participants: ['bob', 'alice', 'priya'], type: 'direct' }))))
  test('exploit: a direct chat under a non-deterministic id is refused', () =>
    denied(setDoc(doc(as('bob'), 'chats/random-id-123'), directChat('bob', 'alice'))))
  test('exploit: messaging into a malformed legacy 3-person "direct" chat is refused', async () => {
    await adb.doc('chats/legacy3').set({ type: 'direct', participants: ['bob', 'alice', 'priya'], status: 'accepted' })
    await denied(addDoc(collection(as('bob'), 'chats/legacy3/messages'), msg('bob')))
  })
  test('exploit: converting an existing direct chat into a group is refused', async () => {
    await adb.doc('chats/alice_bob').set({ type: 'direct', participants: ['alice', 'bob'], status: 'accepted' })
    await denied(updateDoc(doc(as('bob'), 'chats/alice_bob'), { type: 'group', admins: ['bob'] }))
  })
  test('control: a 1:1 chat with someone who blocked you is refused (pre-existing)', () =>
    denied(setDoc(doc(as('bob'), 'chats/bob_priya'), directChat('bob', 'priya'))))
  test('control: a chat with yourself is refused', () =>
    denied(setDoc(doc(as('bob'), 'chats/bob_bob'), directChat('bob', 'bob'))))
  test('legit: getOrCreateChat shapes (accepted or pending, either id order) still work', async () => {
    // Phase 4A (WS2): an ACCEPTED chat now needs a real follow in either
    // direction (the client already only creates it then); seed one.
    await adb.doc('follows/alice_bob').set({ followerId: 'alice', followingId: 'bob' })
    await ok(setDoc(doc(as('alice'), 'chats/alice_bob'), directChat('alice', 'bob')))
    await ok(setDoc(doc(as('rohan'), 'chats/alice_rohan'), directChat('rohan', 'alice', { status: 'pending', requestedBy: 'rohan' })))
  })
  test('legit: messaging in a normal 1:1 chat still works; blocked pair still refused', async () => {
    await adb.doc('chats/alice_bob').set({ type: 'direct', participants: ['alice', 'bob'], status: 'accepted' })
    await ok(addDoc(collection(as('bob'), 'chats/alice_bob/messages'), msg('bob')))
    await adb.doc('chats/bob_priya').set({ type: 'direct', participants: ['bob', 'priya'], status: 'accepted' }) // pre-existing chat, block added later
    await denied(addDoc(collection(as('bob'), 'chats/bob_priya/messages'), msg('bob')))
  })
})

describe('P0-2 block bypass — group chats', () => {
  test('exploit: a client creates a group containing someone who blocked them', () =>
    denied(addDoc(collection(as('bob'), 'chats'), groupDoc('bob', ['bob', 'priya', 'alice']))))
  test('exploit: any client-side group creation is refused (groups are created by the server, which checks blocks)', () =>
    denied(addDoc(collection(as('alice'), 'chats'), groupDoc('alice', ['alice', 'bob', 'rohan']))))
  test('exploit: a group admin adds someone who blocked them through a direct write', async () => {
    await adb.doc('chats/g1').set(seededGroup('bob', ['bob', 'alice', 'rohan']))
    await denied(updateDoc(doc(as('bob'), 'chats/g1'), { participants: ['bob', 'alice', 'rohan', 'priya'] }))
  })
  test('legit: admins remove members, members leave, everyone keeps using the chat', async () => {
    await adb.doc('chats/g1').set(seededGroup('alice', ['alice', 'bob', 'rohan', 'cy']))
    await ok(updateDoc(doc(as('alice'), 'chats/g1'), { participants: ['alice', 'bob', 'rohan'], admins: ['alice'] }))
    await ok(updateDoc(doc(as('rohan'), 'chats/g1'), { participants: ['alice', 'bob'] }))
    await ok(updateDoc(doc(as('bob'), 'chats/g1'), { lastMessage: 'hi', lastSenderId: 'bob', readBy: ['bob'] }))
    await ok(addDoc(collection(as('bob'), 'chats/g1/messages'), msg('bob')))
    await ok(updateDoc(doc(as('alice'), 'chats/g1'), { groupName: 'Renamed' }))
  })
  test('legit: a non-admin still cannot add members', async () => {
    await adb.doc('chats/g1').set(seededGroup('alice', ['alice', 'bob', 'rohan']))
    await denied(updateDoc(doc(as('bob'), 'chats/g1'), { participants: ['alice', 'bob', 'rohan', 'cy'] }))
  })
})

describe('P0-2 block bypass — server group creation (createGroupChat / addGroupMembers)', () => {
  const create = (uid, data) => groupChats().createGroup({ auth: uid ? { uid } : null, data })
  const add = (uid, data) => groupChats().addMembers({ auth: uid ? { uid } : null, data })
  test('legit: a verified user creates a group; same document shape as before', async () => {
    const r = await create('alice', { memberUids: ['bob', 'rohan'], groupName: '  Study  ', groupAvatar: '' })
    expect(r.skipped).toBe(0)
    const g = (await adb.doc(`chats/${r.chatId}`).get()).data()
    expect(g).toMatchObject({ type: 'group', participants: ['alice', 'bob', 'rohan'], admins: ['alice'], createdBy: 'alice', groupName: 'Study', status: 'accepted', readBy: ['alice', 'bob', 'rohan'] })
  })
  test('exploit (server path): someone who blocked the creator is never added', async () => {
    const r = await create('bob', { memberUids: ['priya', 'alice', 'rohan'], groupName: 'Hi' })
    expect(r.skipped).toBe(1)
    expect((await adb.doc(`chats/${r.chatId}`).get()).data().participants).toEqual(['bob', 'alice', 'rohan'])
  })
  test('exploit (server path): the creator cannot add someone THEY blocked either', async () => {
    await adb.doc('users/alice/blockedUsers/cy').set({ blockedUid: 'cy' })
    const r = await create('alice', { memberUids: ['cy', 'bob', 'rohan'], groupName: 'Hi' })
    expect((await adb.doc(`chats/${r.chatId}`).get()).data().participants).not.toContain('cy')
  })
  test('if blocks leave fewer than 2 other members, nothing is created', async () => {
    await expect(create('bob', { memberUids: ['priya', 'alice'], groupName: 'Hi' })).rejects.toMatchObject({ code: 'failed-precondition' })
    expect((await adb.collection('chats').get()).size).toBe(0)
  })
  test('refused: signed out, unverified, suspended, no name, unknown members', async () => {
    await expect(create(null, { memberUids: ['bob', 'rohan'], groupName: 'x' })).rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(create('unver', { memberUids: ['bob', 'rohan'], groupName: 'x' })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(create('susp', { memberUids: ['bob', 'rohan'], groupName: 'x' })).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(create('alice', { memberUids: ['bob', 'rohan'], groupName: '   ' })).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(create('alice', { memberUids: ['bob', 'ghost'], groupName: 'x' })).rejects.toMatchObject({ code: 'failed-precondition' })
  })
  test('legit: an admin adds a member; blocked invitees are skipped; non-admins and 1:1 chats refused', async () => {
    await adb.doc('chats/g1').set(seededGroup('bob', ['bob', 'alice', 'rohan']))
    const r = await add('bob', { chatId: 'g1', memberUids: ['cy', 'priya'] })
    expect(r).toMatchObject({ added: 1, skipped: 1 })
    expect((await adb.doc('chats/g1').get()).data().participants).toEqual(['bob', 'alice', 'rohan', 'cy'])
    await expect(add('alice', { chatId: 'g1', memberUids: ['cy'] })).rejects.toMatchObject({ code: 'permission-denied' })
    await adb.doc('chats/alice_bob').set({ type: 'direct', participants: ['alice', 'bob'] })
    await expect(add('alice', { chatId: 'alice_bob', memberUids: ['cy'] })).rejects.toMatchObject({ code: 'failed-precondition' })
  })
})

describe('P0-2 block bypass — calls', () => {
  const call = (from, to, extra = {}) => ({ callerUid: from, calleeUid: to, chatId: [from, to].sort().join('_'), type: 'voice', status: 'ringing', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra })
  test('exploit: someone who was blocked starts a ringing call to the blocker', () =>
    denied(setDoc(doc(as('bob'), 'calls/c1'), call('bob', 'priya'))))
  test('exploit: the blocker cannot be rung by someone they blocked in either direction', async () => {
    await adb.doc('users/alice/blockedUsers/rohan').set({ blockedUid: 'rohan' })
    await denied(setDoc(doc(as('alice'), 'calls/c2'), call('alice', 'rohan')))
  })
  test('exploit: calling yourself is refused', () => denied(setDoc(doc(as('bob'), 'calls/c3'), call('bob', 'bob'))))
  test('legit: a normal call is created, answered and ended', async () => {
    await ok(setDoc(doc(as('alice'), 'calls/c4'), call('alice', 'bob')))
    await ok(updateDoc(doc(as('bob'), 'calls/c4'), { status: 'active', answer: { type: 'answer', sdp: 'x' }, updatedAt: serverTimestamp() }))
    await ok(updateDoc(doc(as('alice'), 'calls/c4'), { status: 'ended', endedAt: serverTimestamp(), updatedAt: serverTimestamp() }))
  })
})

// =============================================================================
// P0-3 — forged notifications
// =============================================================================
describe('P0-3 forged notifications — post likes', () => {
  beforeEach(async () => {
    await adb.doc('posts/p1').set({ userId: 'alice', visibility: 'public', text: 'hello', likedBy: ['rohan'], likesCount: 1, commentsCount: 0 })
    await adb.doc('posts/legacy').set({ userId: 'alice', visibility: 'public', text: 'old post' })
  })
  test('exploit: adding someone else to likedBy ("Priya liked your post")', () =>
    denied(updateDoc(doc(as('bob'), 'posts/p1'), { likedBy: arrayUnion('priya'), likesCount: increment(1) })))
  test('exploit: adding yourself AND someone else in one write', () =>
    denied(updateDoc(doc(as('bob'), 'posts/p1'), { likedBy: ['rohan', 'bob', 'priya'], likesCount: 3 })))
  test("exploit: removing someone else's like", () =>
    denied(updateDoc(doc(as('bob'), 'posts/p1'), { likedBy: arrayRemove('rohan'), likesCount: increment(-1) })))
  test('exploit: a real like with an inflated count', () =>
    denied(updateDoc(doc(as('bob'), 'posts/p1'), { likedBy: arrayUnion('bob'), likesCount: increment(50) })))
  test('exploit: likedBy rewritten without touching the count', () =>
    denied(updateDoc(doc(as('bob'), 'posts/p1'), { likedBy: ['rohan', 'bob'] })))
  test('legit: like and unlike exactly as engagementService does (transaction)', async () => {
    const like = (uid) => runTransaction(as(uid), async (tx) => { const r = doc(as(uid), 'posts/p1'); await tx.get(r); tx.update(r, { likedBy: arrayUnion(uid), likesCount: increment(1) }) })
    const unlike = (uid) => runTransaction(as(uid), async (tx) => { const r = doc(as(uid), 'posts/p1'); await tx.get(r); tx.update(r, { likedBy: arrayRemove(uid), likesCount: increment(-1) }) })
    await ok(like('bob'))
    expect((await adb.doc('posts/p1').get()).data()).toMatchObject({ likedBy: ['rohan', 'bob'], likesCount: 2 })
    await ok(unlike('bob'))
    expect((await adb.doc('posts/p1').get()).data()).toMatchObject({ likedBy: ['rohan'], likesCount: 1 })
    await ok(like('alice')) // owners can like their own post, as before
  })
  test('legit: liking an older post that has no likedBy / likesCount yet', () =>
    ok(updateDoc(doc(as('bob'), 'posts/legacy'), { likedBy: arrayUnion('bob'), likesCount: increment(1) })))
  test('legit: the author still edits their post; other counters are unchanged by this fix', async () => {
    await ok(updateDoc(doc(as('alice'), 'posts/p1'), { text: 'edited' }))
    await ok(updateDoc(doc(as('bob'), 'posts/p1'), { commentsCount: increment(1) }))
  })
})

describe('P0-3 forged notifications — comment likes and pins', () => {
  beforeEach(async () => {
    await adb.doc('posts/p1').set({ userId: 'alice', visibility: 'public', text: 'hello', likedBy: [], likesCount: 0 })
    await adb.doc('posts/p1/comments/c1').set({ userId: 'rohan', text: 'nice', likedBy: [], likesCount: 0, pinned: false, replyCount: 0 })
    await adb.doc('posts/p1/comments/c2').set({ userId: 'cy', text: 'first', likedBy: [], likesCount: 0, pinned: true, replyCount: 0 })
  })
  test('exploit: forging a like on a comment by someone else', () =>
    denied(updateDoc(doc(as('bob'), 'posts/p1/comments/c1'), { likedBy: arrayUnion('priya'), likesCount: increment(1) })))
  test("exploit: pinning a comment on someone else's post (\"Alice pinned your comment\")", () =>
    denied(updateDoc(doc(as('bob'), 'posts/p1/comments/c1'), { pinned: true })))
  test("exploit: the commenter can't pin their own comment either", () =>
    denied(updateDoc(doc(as('rohan'), 'posts/p1/comments/c1'), { pinned: true })))
  test('legit: like / unlike a comment', async () => {
    await ok(updateDoc(doc(as('bob'), 'posts/p1/comments/c1'), { likedBy: arrayUnion('bob'), likesCount: increment(1) }))
    await ok(updateDoc(doc(as('bob'), 'posts/p1/comments/c1'), { likedBy: arrayRemove('bob'), likesCount: increment(-1) }))
  })
  test('legit: the post owner pins (unpinning the previous one in the same batch) and unpins', async () => {
    const b = writeBatch(as('alice'))
    b.update(doc(as('alice'), 'posts/p1/comments/c2'), { pinned: false })
    b.update(doc(as('alice'), 'posts/p1/comments/c1'), { pinned: true })
    await ok(b.commit())
    await ok(updateDoc(doc(as('alice'), 'posts/p1/comments/c1'), { pinned: false }))
  })
  test('legit: replies still bump replyCount; authors still edit their comment', async () => {
    await ok(updateDoc(doc(as('bob'), 'posts/p1/comments/c1'), { replyCount: increment(1) }))
    await ok(updateDoc(doc(as('rohan'), 'posts/p1/comments/c1'), { text: 'edited', edited: true, editedAt: serverTimestamp(), mentions: [] }))
  })
})

describe('P0-3 forged notifications — badges, level-up, streaks', () => {
  beforeEach(async () => {
    await adb.doc('userProgress/alice').set({ xp: 120, level: 2, campusPoints: 10, reputationScore: 0, contributionsCount: 1, currentStreak: 3, longestStreak: 3, lastActivityDate: '2026-11-25', badgeCount: 1 })
  })
  test('exploit: awarding someone else a badge ("Badge unlocked")', () =>
    denied(setDoc(doc(as('bob'), 'userBadges/alice/earned/early_bird'), { badgeId: 'early_bird', earnedAt: serverTimestamp(), seen: false })))
  test("exploit: raising someone else's level (level-up notification)", () =>
    denied(updateDoc(doc(as('bob'), 'userProgress/alice'), { level: 3, updatedAt: serverTimestamp() })))
  test("exploit: raising someone else's streak (streak notification)", () =>
    denied(updateDoc(doc(as('bob'), 'userProgress/alice'), { currentStreak: 7, longestStreak: 7, lastActivityDate: '2026-11-26' })))
  test("exploit: creating someone else's progress with a forged level or huge XP", async () => {
    await denied(setDoc(doc(as('bob'), 'userProgress/rohan'), { xp: 50, level: 30 }))
    await denied(setDoc(doc(as('bob'), 'userProgress/rohan'), { xp: 999999 }))
  })
  test("exploit: incrementing someone else's badge count", () =>
    denied(updateDoc(doc(as('bob'), 'userProgress/alice'), { badgeCount: increment(1) })))
  // Phase 4A (server-authoritative gamification): badges, XP, levels and
  // streaks are now awarded ONLY by the server (functions/functions/gamification.js,
  // tested in phase4a-gamification.emulator.test.mjs). These former client
  // paths are refused; marking a server-awarded badge seen still works.
  test('server-only: clients earn no badge themselves; marking a badge seen still works', async () => {
    await denied(setDoc(doc(as('alice'), 'userBadges/alice/earned/verified_campus'), { badgeId: 'verified_campus', earnedAt: serverTimestamp(), seen: false }))
    await denied(setDoc(doc(as('alice'), 'userBadges/alice/earned/early_bird'), { badgeId: 'early_bird', earnedAt: serverTimestamp(), seen: false }))
    await adb.doc('userBadges/alice/earned/rising_star').set({ badgeId: 'rising_star', seen: false })
    await ok(updateDoc(doc(as('alice'), 'userBadges/alice/earned/rising_star'), { seen: true }))
  })
  test("server-only: no cross-user XP award from a client", async () => {
    await denied(setDoc(doc(as('bob'), 'userProgress/alice'), { xp: 125, campusPoints: 10, reputationScore: 0, contributionsCount: 1, updatedAt: serverTimestamp() }, { merge: true }))
    await denied(setDoc(doc(as('bob'), 'userProgress/rohan'), { xp: 5, updatedAt: serverTimestamp() }, { merge: true }))
  })
  test('server-only: the owner cannot set their own XP, level or streak', () =>
    denied(setDoc(doc(as('alice'), 'userProgress/alice'), { xp: 300, level: 3, currentStreak: 4, longestStreak: 4, lastActivityDate: '2026-11-26', updatedAt: serverTimestamp() }, { merge: true })))
})

// =============================================================================
// P0-4 — followers-only stories through specially formed follow records
// =============================================================================
describe('P0-4 follow records and followers-only stories', () => {
  beforeEach(async () => {
    await adb.doc('stories/fs1').set({ userId: 'alice', visibility: 'followers', mediaType: 'image', storagePath: 'stories/alice/fs1/1.jpg', likesCount: 0, createdAt: Timestamp.now(), expiresAt: live })
  })
  test('exploit: a follow record named viewer_owner that points at yourself', () =>
    denied(setDoc(doc(as('bob'), 'follows/bob_alice'), { followerId: 'bob', followingId: 'bob', createdAt: serverTimestamp() })))
  test('exploit: a follow record whose id does not match its fields', () =>
    denied(setDoc(doc(as('bob'), 'follows/bob_alice'), { followerId: 'bob', followingId: 'rohan', createdAt: serverTimestamp() })))
  test('exploit: a follow record under an arbitrary id', () =>
    denied(setDoc(doc(as('bob'), 'follows/whatever'), { followerId: 'bob', followingId: 'alice', createdAt: serverTimestamp() })))
  test('exploit: following yourself', () =>
    denied(setDoc(doc(as('bob'), 'follows/bob_bob'), { followerId: 'bob', followingId: 'bob', createdAt: serverTimestamp() })))
  test('exploit: following across a block (either direction)', async () => {
    await denied(setDoc(doc(as('bob'), 'follows/bob_priya'), { followerId: 'bob', followingId: 'priya', createdAt: serverTimestamp() }))
    await denied(setDoc(doc(as('priya'), 'follows/priya_bob'), { followerId: 'priya', followingId: 'bob', createdAt: serverTimestamp() }))
  })
  test('exploit: a malformed follow record that already exists (written before this fix) grants nothing', async () => {
    await adb.doc('follows/bob_alice').set({ followerId: 'bob', followingId: 'bob' })
    await denied(getDoc(doc(as('bob'), 'stories/fs1')))
    await denied(getDocs(query(collection(as('bob'), 'stories'), where('userId', '==', 'alice'), where('visibility', '==', 'followers'))))
    await denied(addDoc(collection(as('bob'), 'stories/fs1/comments'), { uid: 'bob', text: 'hi', createdAt: serverTimestamp() }))
  })
  test('exploit (media): the malformed record does not unlock the story file through getPrivateMediaUrls', async () => {
    await adb.doc('follows/bob_alice').set({ followerId: 'bob', followingId: 'bob' })
    const pm = makePrivateMedia({ db: adb, bucket: { file: () => ({ getSignedUrl: async () => { throw new Error('no signing') } }) }, HttpsError, now: () => NOW, mode: 'proxy' })
    const res = await pm.handle({ auth: { uid: 'bob' }, data: { paths: ['stories/alice/fs1/1.jpg'] } }, { proxyBase: 'https://proxy.test/mediaProxy' })
    expect(Object.keys(res.urls)).toEqual([])
  })
  test('legit: follow (same shape as followUser) → the story, its comments and its media are visible; unfollow', async () => {
    const tx = runTransaction(as('bob'), async (t) => {
      const r = doc(as('bob'), 'follows/bob_alice')
      await t.get(r)
      t.set(r, { followerId: 'bob', followingId: 'alice', createdAt: serverTimestamp() })
      t.update(doc(as('bob'), 'users/alice'), { followersCount: increment(1) })
      t.update(doc(as('bob'), 'users/bob'), { followingCount: increment(1) })
    })
    await ok(tx)
    await ok(getDoc(doc(as('bob'), 'stories/fs1')))
    await ok(getDocs(query(collection(as('bob'), 'stories'), where('userId', '==', 'alice'), where('visibility', '==', 'followers'))))
    await ok(addDoc(collection(as('bob'), 'stories/fs1/comments'), { uid: 'bob', text: 'nice', createdAt: serverTimestamp() }))
    const pm = makePrivateMedia({ db: adb, bucket: { file: () => ({ getSignedUrl: async () => { throw new Error('no signing') } }) }, HttpsError, now: () => NOW, mode: 'proxy' })
    const res = await pm.handle({ auth: { uid: 'bob' }, data: { paths: ['stories/alice/fs1/1.jpg'] } }, { proxyBase: 'https://proxy.test/mediaProxy' })
    expect(Object.keys(res.urls)).toEqual(['stories/alice/fs1/1.jpg'])
    await ok(deleteDoc(doc(as('bob'), 'follows/bob_alice')))
    await denied(getDoc(doc(as('bob'), 'stories/fs1')))
  })
  test('control: non-followers still cannot see the story; the owner always can', async () => {
    await denied(getDoc(doc(as('rohan'), 'stories/fs1')))
    await ok(getDoc(doc(as('alice'), 'stories/fs1')))
  })
})
