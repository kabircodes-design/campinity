// Story interactions: quick emoji reactions (rules + server notification),
// likes on expired stories, story-comment privacy, story replies through
// 1:1 messaging (blocks, verified "Replied to your story" preview).
// Local Firestore emulator only; FCM is a recording fake.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { addDoc, collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore, query, serverTimestamp, setDoc, Timestamp as ClientTimestamp, updateDoc, where } from 'firebase/firestore'

const here = path.dirname(fileURLToPath(import.meta.url))
const FUNCTIONS = path.join(here, '..', '..', 'functions', 'functions')
const require = createRequire(path.join(FUNCTIONS, 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const { FieldValue, Timestamp } = require('firebase-admin/firestore')
const { makeNotificationEngine } = require(path.join(FUNCTIONS, 'notifications', 'engine.js'))
const { makeNotificationTriggers } = require(path.join(FUNCTIONS, 'notifications', 'triggers.js'))
const adminApp = admin.initializeApp({ projectId: PROJECT }, 'story-interactions-test')
const adb = adminApp.firestore()

const sent = []
const messaging = { async sendEachForMulticast(msg) { sent.push(msg); return { successCount: msg.tokens.length, failureCount: 0, responses: msg.tokens.map(() => ({ success: true })) } } }
const engine = makeNotificationEngine({ db: adb, messaging, FieldValue, now: () => Date.UTC(2026, 0, 1, 12, 0), callActionUrl: 'https://example.test/callAction' })
const T = makeNotificationTriggers({ db: adb, engine })

const apps = []
const clients = {}
function as(uid) {
  if (clients[uid]) return clients[uid]
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `si-${uid}-${apps.length}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid, email_verified: true } })
  return (clients[uid] = c)
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const ok = (p) => expect(p).resolves.toBeUndefined()
const inbox = async (uid) => (await adb.collection(`users/${uid}/notifications`).get()).docs.map((d) => ({ id: d.id, ...d.data() }))
const pushesTo = (uid) => sent.filter((m) => m.tokens.includes(`tok-${uid}`))

const react = (uid, storyId, emoji = '🔥', owner = 'alice') =>
  setDoc(doc(as(uid), 'storyReactions', `${storyId}_${uid}`), { storyId, uid, storyOwnerUid: owner, emoji, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
const future = () => Timestamp.fromMillis(Date.now() + 6 * 3600 * 1000)
const past = () => Timestamp.fromMillis(Date.now() - 3600 * 1000)

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  sent.length = 0
  for (const u of ['alice', 'bob', 'cy', 'dan', 'eve']) {
    await adb.doc(`users/${u}`).set({ displayName: u, username: u, verifiedCampus: true })
    await adb.doc(`users/${u}/devices/d1`).set({ enabled: true, fcmToken: `tok-${u}` })
  }
  await adb.doc('stories/pub').set({ userId: 'alice', visibility: 'public', likesCount: 0, expiresAt: future() })
  await adb.doc('stories/cf').set({ userId: 'alice', visibility: 'closeFriends', likesCount: 0, expiresAt: future() })
  await adb.doc('stories/old').set({ userId: 'alice', visibility: 'public', likesCount: 0, expiresAt: past() })
  await adb.doc('users/alice/closeFriends/cy').set({ uid: 'cy' })
  await adb.doc('users/alice/blockedUsers/eve').set({ uid: 'eve' }) // alice blocked eve
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() })

// ------------------------------------------------------------ reactions: rules
describe('quick reactions — writing', () => {
  test('react with one of the five offered emoji', async () => {
    for (const [u, e] of [['bob', '❤️'], ['dan', '😂']]) await ok(react(u, 'pub', e))
    await ok(react('cy', 'cf', '👏'))
  })
  test('one reaction per person per story: a second create is refused; changing the emoji is an update', async () => {
    await ok(react('bob', 'pub', '🔥'))
    await denied(react('bob', 'pub', '😍')) // set on an existing doc = update with createdAt changed → refused
    await ok(updateDoc(doc(as('bob'), 'storyReactions/pub_bob'), { emoji: '😍', updatedAt: serverTimestamp() }))
    expect((await adb.doc('storyReactions/pub_bob').get()).data().emoji).toBe('😍')
  })
  test('only the offered emoji, no extra fields, no forged ids or owners', async () => {
    await denied(react('bob', 'pub', '💩'))
    await denied(react('bob', 'pub', 'lol'))
    await denied(setDoc(doc(as('bob'), 'storyReactions/pub_bob'), { storyId: 'pub', uid: 'bob', storyOwnerUid: 'alice', emoji: '🔥', count: 9, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
    await denied(setDoc(doc(as('bob'), 'storyReactions/anything'), { storyId: 'pub', uid: 'bob', storyOwnerUid: 'alice', emoji: '🔥', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
    await denied(setDoc(doc(as('bob'), 'storyReactions/pub_dan'), { storyId: 'pub', uid: 'dan', storyOwnerUid: 'alice', emoji: '🔥', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
    await denied(react('bob', 'pub', '🔥', 'bob')) // owner pointed at someone else
  })
  test('client-chosen timestamps are refused', async () => {
    await denied(setDoc(doc(as('bob'), 'storyReactions/pub_bob'), { storyId: 'pub', uid: 'bob', storyOwnerUid: 'alice', emoji: '🔥', createdAt: ClientTimestamp.fromMillis(0), updatedAt: serverTimestamp() }))
  })
  test('not on your own story, an expired story, a story you cannot see, across a block, or a missing story', async () => {
    await denied(react('alice', 'pub', '🔥', 'alice'))
    await denied(react('bob', 'old'))
    await denied(react('bob', 'cf')) // not a close friend
    await denied(react('eve', 'pub')) // blocked by the owner
    await denied(react('bob', 'nope'))
  })
  test('changing the emoji: only your own, only the emoji, only to an offered one', async () => {
    await ok(react('bob', 'pub', '🔥'))
    await denied(updateDoc(doc(as('dan'), 'storyReactions/pub_bob'), { emoji: '😂', updatedAt: serverTimestamp() }))
    await denied(updateDoc(doc(as('bob'), 'storyReactions/pub_bob'), { emoji: '🤡', updatedAt: serverTimestamp() }))
    await denied(updateDoc(doc(as('bob'), 'storyReactions/pub_bob'), { storyOwnerUid: 'bob', updatedAt: serverTimestamp() }))
  })
  test('only the person who reacted can remove the reaction', async () => {
    await ok(react('bob', 'pub'))
    await denied(deleteDoc(doc(as('alice'), 'storyReactions/pub_bob')))
    await ok(deleteDoc(doc(as('bob'), 'storyReactions/pub_bob')))
  })
  test('suspended accounts cannot react', async () => {
    await adb.doc('users/dan').update({ moderationStatus: 'suspended' })
    await denied(react('dan', 'pub'))
  })
})

describe('quick reactions — who reacted is private to the owner', () => {
  beforeEach(async () => {
    await adb.doc('storyReactions/pub_bob').set({ storyId: 'pub', uid: 'bob', storyOwnerUid: 'alice', emoji: '🔥' })
  })
  test('the owner lists reactions on their story; the reactor reads their own', async () => {
    const snap = await getDocs(query(collection(as('alice'), 'storyReactions'), where('storyId', '==', 'pub'), where('storyOwnerUid', '==', 'alice')))
    expect(snap.docs.map((d) => d.data().emoji)).toEqual(['🔥'])
    await expect(getDoc(doc(as('bob'), 'storyReactions/pub_bob'))).resolves.toBeTruthy()
  })
  test('nobody else can read or list them', async () => {
    await denied(getDoc(doc(as('dan'), 'storyReactions/pub_bob')))
    await denied(getDocs(query(collection(as('dan'), 'storyReactions'), where('storyId', '==', 'pub'))))
    await denied(getDocs(query(collection(as('dan'), 'storyReactions'), where('storyOwnerUid', '==', 'alice'))))
  })
})

// ------------------------------------------------------------ likes + comments
describe('likes and comments', () => {
  const like = (uid, storyId) => setDoc(doc(as(uid), 'storyLikes', `${storyId}_${uid}`), { storyId, uid, storyOwnerUid: 'alice', createdAt: serverTimestamp() })
  test('an expired story can no longer be liked', async () => {
    await ok(like('bob', 'pub'))
    await denied(like('bob', 'old'))
  })
  test('the owner sees who liked; others cannot', async () => {
    await ok(like('bob', 'pub'))
    expect((await getDocs(query(collection(as('alice'), 'storyLikes'), where('storyId', '==', 'pub'), where('storyOwnerUid', '==', 'alice')))).size).toBe(1)
    await denied(getDocs(query(collection(as('dan'), 'storyLikes'), where('storyId', '==', 'pub'))))
  })
  test('comments on a close-friends story are readable only by people who can see the story', async () => {
    await adb.collection('stories/cf/comments').add({ uid: 'cy', text: 'nice', createdAt: FieldValue.serverTimestamp() })
    await expect(getDocs(collection(as('cy'), 'stories/cf/comments'))).resolves.toBeTruthy()
    await expect(getDocs(collection(as('alice'), 'stories/cf/comments'))).resolves.toBeTruthy()
    await denied(getDocs(collection(as('bob'), 'stories/cf/comments')))
  })
  test('blocked people cannot read or post comments on a public story', async () => {
    await denied(getDocs(collection(as('eve'), 'stories/pub/comments')))
    await denied(addDoc(collection(as('eve'), 'stories/pub/comments'), { uid: 'eve', text: 'hi', createdAt: serverTimestamp() }))
    await expect(addDoc(collection(as('bob'), 'stories/pub/comments'), { uid: 'bob', text: 'hi', createdAt: serverTimestamp() })).resolves.toBeTruthy()
  })
  test('no new comments on an expired story', () =>
    denied(addDoc(collection(as('bob'), 'stories/old/comments'), { uid: 'bob', text: 'late', createdAt: serverTimestamp() })))
})

// ------------------------------------------------------------ replies via 1:1 chat
describe('story replies go through 1:1 messaging', () => {
  const reply = (uid, chatId, text = 'love this') =>
    addDoc(collection(as(uid), `chats/${chatId}/messages`), { senderId: uid, text, type: 'shared_story', read: false, edited: false, editedAt: null, deletedFor: [], reactions: {}, sharedPayload: { referenceId: 'pub', referenceType: 'story', preview: { title: "alice's story" } }, context: { kind: 'storyReply', storyId: 'pub' }, createdAt: serverTimestamp() })
  beforeEach(async () => {
    await adb.doc('chats/alice_bob').set({ participants: ['alice', 'bob'], type: 'direct', status: 'accepted' })
    await adb.doc('chats/alice_eve').set({ participants: ['alice', 'eve'], type: 'direct', status: 'accepted' })
  })
  test('a participant can reply into the chat', async () => {
    await expect(reply('bob', 'alice_bob')).resolves.toBeTruthy()
  })
  test('not a participant: refused', () => denied(reply('dan', 'alice_bob')))
  test('a blocked pair cannot message in an existing chat (either direction)', async () => {
    await denied(reply('eve', 'alice_eve'))
    await denied(reply('alice', 'alice_eve'))
  })
  test('group chats are unaffected by the 1:1 block check', async () => {
    await adb.doc('chats/g1').set({ participants: ['alice', 'bob', 'eve'], type: 'group', status: 'accepted' })
    await expect(addDoc(collection(as('bob'), 'chats/g1/messages'), { senderId: 'bob', text: 'hi', type: 'text', read: false, edited: false, editedAt: null, deletedFor: [], reactions: {}, createdAt: serverTimestamp() })).resolves.toBeTruthy()
  })
})

// ------------------------------------------------------------ server notifications
describe('notifications (server-created)', () => {
  const written = (before, after, reactionId) => T.onStoryReactionWritten({ before, after, params: { reactionId: reactionId || (after ? `${after.storyId}_${after.uid}` : '') } })

  test('a reaction notifies the real owner, with the emoji; grouped per story', async () => {
    await written(null, { storyId: 'pub', uid: 'bob', storyOwnerUid: 'cy', emoji: '🔥' }) // owner field is ignored
    await written(null, { storyId: 'pub', uid: 'dan', storyOwnerUid: 'alice', emoji: '😂' })
    const [n] = await inbox('alice')
    expect(n).toMatchObject({ type: 'story_reaction', storyId: 'pub', actorCount: 2, preview: '😂', route: '/home', server: true })
    expect(await inbox('cy')).toHaveLength(0)
    expect(pushesTo('alice').map((p) => p.notification.body)).toEqual(['bob reacted 🔥 to your story', 'dan and 1 other reacted to your story'])
  })
  test('changing your emoji, or a retry, does not notify again', async () => {
    await written(null, { storyId: 'pub', uid: 'bob', emoji: '🔥' })
    await written({ storyId: 'pub', uid: 'bob', emoji: '🔥' }, { storyId: 'pub', uid: 'bob', emoji: '😍' })
    await written(null, { storyId: 'pub', uid: 'bob', emoji: '🔥' })
    expect(pushesTo('alice')).toHaveLength(1)
    expect((await inbox('alice'))[0].actorCount).toBe(1)
  })
  test('no notification for: own story, removed reaction, unknown emoji, forged id, missing story', async () => {
    await written(null, { storyId: 'pub', uid: 'alice', emoji: '🔥' })
    await written({ storyId: 'pub', uid: 'bob', emoji: '🔥' }, null)
    await written(null, { storyId: 'pub', uid: 'bob', emoji: '💩' })
    await written(null, { storyId: 'pub', uid: 'bob', emoji: '🔥' }, 'pub_dan')
    await written(null, { storyId: 'nope', uid: 'bob', emoji: '🔥' })
    expect(await inbox('alice')).toHaveLength(0)
  })
  test('respects blocks and the "likes" notification preference', async () => {
    await written(null, { storyId: 'pub', uid: 'eve', emoji: '🔥' }) // alice blocked eve
    expect(await inbox('alice')).toHaveLength(0)
    await adb.doc('users/alice').update({ notificationPreferences: { likes: false } })
    await written(null, { storyId: 'pub', uid: 'bob', emoji: '🔥' })
    expect(await inbox('alice')).toHaveLength(0)
  })
  test('a story reply is announced as "Replied to your story" — only when the story is really the recipient’s', async () => {
    await adb.doc('chats/alice_bob').set({ participants: ['alice', 'bob'], type: 'direct', status: 'accepted' })
    await adb.doc('chats/bob_dan').set({ participants: ['bob', 'dan'], type: 'direct', status: 'accepted' })
    const msg = (storyId) => ({ senderId: 'bob', type: 'shared_story', text: 'this is so good', sharedPayload: { referenceId: storyId, referenceType: 'story', preview: { title: "alice's story" } }, context: { kind: 'storyReply', storyId } })
    await T.onMessageCreated({ data: msg('pub'), params: { chatId: 'alice_bob', messageId: 'm1' } })
    expect(pushesTo('alice')).toHaveLength(1) // the message push only — no second alert
    expect(pushesTo('alice')[0].notification.body).toBe('Replied to your story: this is so good')
    // Feed: "replied to your story" (not "shared something"), opening the chat.
    expect(await inbox('alice')).toMatchObject([{ type: 'story_reply', storyId: 'pub', chatId: 'alice_bob', preview: 'this is so good', route: '/messages/alice_bob', server: true }])
    // A retried trigger does not add a second entry.
    await T.onMessageCreated({ data: msg('pub'), params: { chatId: 'alice_bob', messageId: 'm1' } })
    expect((await inbox('alice')).filter((n) => n.type === 'story_reply')).toHaveLength(1)
    // Forged context: claims a story that isn't the recipient's → treated as an ordinary share.
    await T.onMessageCreated({ data: msg('pub'), params: { chatId: 'bob_dan', messageId: 'm2' } })
    expect(pushesTo('dan')[0].notification.body).toBe("Shared: alice's story")
    expect((await inbox('dan')).map((n) => n.type)).toEqual(['share'])
  })
  test('nobody can write a notification from the client', () =>
    denied(setDoc(doc(as('bob'), 'users/alice/notifications/x'), { type: 'story_reaction', actorUid: 'bob', storyId: 'pub', preview: '🔥', read: false })))
})
