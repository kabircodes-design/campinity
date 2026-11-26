// Group / conversation integrity: ordinary members can't delete or empty a
// group; accepted conversations can't be hard-deleted by one side; declining
// a pending message request (RequestsPage "Delete request") works.
// Local Firestore emulator only.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase/app'
import { arrayUnion, collection, connectFirestoreEmulator, deleteDoc, doc, getDocs, getFirestore, updateDoc, writeBatch } from 'firebase/firestore'

const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '..', '..', 'functions', 'functions', 'index.js'))
const PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8089)
const PROJECT = 'demo-campinity-rules'
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${PORT}`
const admin = require('firebase-admin')
const adminApp = admin.initializeApp({ projectId: PROJECT }, 'chat-integrity-seed')
const adb = adminApp.firestore()

const apps = []
const clients = {}
function as(uid) {
  if (clients[uid]) return clients[uid]
  const a = initializeApp({ projectId: PROJECT, apiKey: 'k' }, `ci-${uid}`)
  apps.push(a)
  const c = getFirestore(a)
  connectFirestoreEmulator(c, '127.0.0.1', PORT, { mockUserToken: { user_id: uid, sub: uid } })
  return (clients[uid] = c)
}
const denied = (p) => expect(p).rejects.toMatchObject({ code: 'permission-denied' })
const ok = (p) => expect(p).resolves.toBeUndefined()
const MEMBERS = ['ana', 'ben', 'cy', 'dee']

beforeEach(async () => {
  await fetch(`http://127.0.0.1:${PORT}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  for (const u of [...MEMBERS, 'eve', 'mallory']) await adb.doc(`users/${u}`).set({ displayName: u, verifiedCampus: true, profileCompleted: true })
  await adb.doc('chats/grp').set({ type: 'group', participants: MEMBERS, admins: ['ana'], createdBy: 'ana', groupName: 'Study', status: 'accepted' })
  await adb.doc('chats/grp/messages/m1').set({ senderId: 'ben', text: 'hello group' })
  await adb.doc('chats/ana_ben').set({ type: 'direct', participants: ['ana', 'ben'], status: 'accepted' })
  await adb.doc('chats/ana_ben/messages/a1').set({ senderId: 'ana', text: 'hi' })
  await adb.doc('chats/ana_ben/messages/b1').set({ senderId: 'ben', text: 'hey' })
  await adb.doc('chats/ana_cy').set({ type: 'direct', participants: ['ana', 'cy'], status: 'pending', requestedBy: 'ana', pendingMessageCount: 1 })
  await adb.doc('chats/ana_cy/messages/r1').set({ senderId: 'ana', text: 'can we talk?' })
})
afterAll(async () => { await Promise.all(apps.map((a) => deleteApp(a))); await adminApp.delete() })

describe('groups', () => {
  test('an ordinary member cannot delete the group for everyone', () => denied(deleteDoc(doc(as('ben'), 'chats/grp'))))
  test('not even an admin can hard-delete a group from the app', () => denied(deleteDoc(doc(as('ana'), 'chats/grp'))))
  test('an ordinary member cannot remove other members', () =>
    denied(updateDoc(doc(as('ben'), 'chats/grp'), { participants: ['ana', 'ben', 'dee'] })))
  test('an ordinary member cannot empty the group down to themselves', () =>
    denied(updateDoc(doc(as('ben'), 'chats/grp'), { participants: ['ben'] })))
  test('an ordinary member cannot add strangers', () =>
    denied(updateDoc(doc(as('ben'), 'chats/grp'), { participants: [...MEMBERS, 'mallory'] })))
  test('leaving and removing someone else in the same write is refused', () =>
    denied(updateDoc(doc(as('ben'), 'chats/grp'), { participants: ['ana', 'dee'] })))
  test('an ordinary member CAN leave', () => ok(updateDoc(doc(as('ben'), 'chats/grp'), { participants: ['ana', 'cy', 'dee'] })))
  // Phase 1 (P0-2): adding members now goes through the addGroupMembers
  // callable, which checks blocks against every invitee — a client write can
  // only remove (admins) or leave. Covered in phase1-security.emulator.test.mjs.
  test('an admin can remove members; adding is server-only (block-checked callable)', async () => {
    await ok(updateDoc(doc(as('ana'), 'chats/grp'), { participants: ['ana', 'ben', 'dee'] }))
    await denied(updateDoc(doc(as('ana'), 'chats/grp'), { participants: ['ana', 'ben', 'dee', 'eve'] }))
  })
  test('ordinary members still update the chat normally (last message, read state)', () =>
    ok(updateDoc(doc(as('ben'), 'chats/grp'), { lastMessage: 'hi', lastSenderId: 'ben', readBy: ['ben'] })))
  test("a member cannot delete someone else's group message", () => denied(deleteDoc(doc(as('cy'), 'chats/grp/messages/m1'))))
})

describe('accepted 1:1 conversations', () => {
  test('one side cannot hard-delete the conversation for both', () => denied(deleteDoc(doc(as('ben'), 'chats/ana_ben'))))
  test('"Delete chat" (hide for me) still works', () => ok(updateDoc(doc(as('ben'), 'chats/ana_ben'), { deletedFor: arrayUnion('ben') })))
  test("cannot delete the other person's message; can delete your own", async () => {
    await denied(deleteDoc(doc(as('ben'), 'chats/ana_ben/messages/a1')))
    await ok(deleteDoc(doc(as('ben'), 'chats/ana_ben/messages/b1')))
  })
})

describe('pending message requests', () => {
  const declineAs = async (uid) => {
    const c = as(uid)
    const msgs = await getDocs(collection(c, 'chats/ana_cy/messages'))
    const batch = writeBatch(c)
    msgs.docs.forEach((d) => batch.delete(d.ref))
    batch.delete(doc(c, 'chats/ana_cy'))
    return batch.commit()
  }
  test('the recipient can decline (delete) a request, as RequestsPage does', () => ok(declineAs('cy')))
  test('the requester can withdraw their own request', () => ok(declineAs('ana')))
  test('an outsider cannot delete it', () => denied(deleteDoc(doc(as('mallory'), 'chats/ana_cy'))))
})
