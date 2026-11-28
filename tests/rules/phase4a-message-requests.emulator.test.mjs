// Phase 4A · WS2 message requests (audit P1-1). The pending/accepted decision
// and "who can message me" used to run only in the client
// (chatService.getOrCreateChat); the rules accepted any `status`. Now the rules
// decide: a new 1:1 chat starts ACCEPTED only if either person really follows
// the other (a follow record with matching fields), otherwise it must be a
// PENDING request from the caller; and a user whose messagePrivacy is
// 'following' can only be contacted by people they follow.
import { afterAll, beforeEach, describe, test } from 'vitest'
import { addDoc, collection, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'
import { denied, makeHarness, ok } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-requests')
const { adb, as, follow } = h

const chat = (a, b, extra = {}) => ({ participants: [a, b], status: 'accepted', requestedBy: null, pendingMessageCount: 0, pinnedBy: [], mutedBy: [], archivedBy: [], lastMessage: '', lastMessageAt: serverTimestamp(), lastSenderId: null, readBy: [a, b], createdAt: serverTimestamp(), ...extra })
const request = (a, b) => chat(a, b, { status: 'pending', requestedBy: a })
const msg = (uid, text = 'hi') => ({ senderId: uid, text, type: 'text', read: false, edited: false, editedAt: null, deletedFor: [], reactions: {}, createdAt: serverTimestamp() })

beforeEach(async () => {
  await h.reset()
  await h.seedUsers({ alice: {}, bob: { messagePrivacy: 'following' }, carol: {}, dave: {} })
})
afterAll(() => h.close())

describe('exploits (refused)', () => {
  test('an ACCEPTED chat between two people who do not follow each other', () =>
    denied(setDoc(doc(as('carol'), 'chats/carol_dave'), chat('carol', 'dave'))))
  test('an ACCEPTED chat backed only by a malformed legacy follow record (right id, wrong fields)', async () => {
    await adb.doc('follows/carol_dave').set({ followerId: 'mallory', followingId: 'dave' })
    await denied(setDoc(doc(as('carol'), 'chats/carol_dave'), chat('carol', 'dave')))
  })
  test("a REQUEST to someone who only accepts messages from people they follow (they don't follow the sender)", () =>
    denied(setDoc(doc(as('alice'), 'chats/alice_bob'), request('alice', 'bob'))))
  test("an ACCEPTED chat to a 'following only' user the sender follows (but who doesn't follow back)", async () => {
    await follow('alice', 'bob')
    await denied(setDoc(doc(as('alice'), 'chats/alice_bob'), chat('alice', 'bob')))
  })
  test('a request that pretends messages were already counted, or names someone else as requester', async () => {
    await denied(setDoc(doc(as('carol'), 'chats/carol_dave'), chat('carol', 'dave', { status: 'pending', requestedBy: 'carol', pendingMessageCount: 1 })))
    await denied(setDoc(doc(as('carol'), 'chats/carol_dave'), chat('carol', 'dave', { status: 'pending', requestedBy: 'dave' })))
  })
  test('an unknown status value', () =>
    denied(setDoc(doc(as('carol'), 'chats/carol_dave'), chat('carol', 'dave', { status: 'friends' }))))
})

describe('legitimate flows (allowed)', () => {
  test('no follow either way -> a pending request from the caller', () =>
    ok(setDoc(doc(as('carol'), 'chats/carol_dave'), request('carol', 'dave'))))
  test('the caller follows the other person -> accepted', async () => {
    await follow('carol', 'dave')
    await ok(setDoc(doc(as('carol'), 'chats/carol_dave'), chat('carol', 'dave')))
  })
  test('the other person follows the caller -> accepted', async () => {
    await follow('dave', 'carol')
    await ok(setDoc(doc(as('carol'), 'chats/carol_dave'), chat('carol', 'dave')))
  })
  test("'following only' user who follows the sender -> allowed (accepted)", async () => {
    await follow('bob', 'alice')
    await ok(setDoc(doc(as('alice'), 'chats/alice_bob'), chat('alice', 'bob')))
  })
  test('request flow end to end: first message, recipient accepts, then both can write', async () => {
    await ok(setDoc(doc(as('carol'), 'chats/carol_dave'), request('carol', 'dave')))
    await ok(addDoc(collection(as('carol'), 'chats/carol_dave/messages'), msg('carol')))
    await ok(updateDoc(doc(as('carol'), 'chats/carol_dave'), { pendingMessageCount: 1 }))
    await denied(addDoc(collection(as('carol'), 'chats/carol_dave/messages'), msg('carol', 'second'))) // cap (pre-existing)
    await ok(updateDoc(doc(as('dave'), 'chats/carol_dave'), { status: 'accepted' }))
    await ok(addDoc(collection(as('dave'), 'chats/carol_dave/messages'), msg('dave')))
  })
  test('existing chats are unaffected (created before this rule, no follow)', async () => {
    await adb.doc('chats/alice_carol').set({ participants: ['alice', 'carol'], type: 'direct', status: 'accepted', requestedBy: null, pendingMessageCount: 0 })
    await ok(addDoc(collection(as('alice'), 'chats/alice_carol/messages'), msg('alice')))
  })
})
