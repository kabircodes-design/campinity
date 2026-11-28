// Phase 4A · WS1 chat attachment URLs (audit P1-7). Message rules didn't
// validate imageUrl/fileUrl, so a participant could post a "file" that opens
// javascript: or a phishing page, or an "image" that loads an external
// tracking pixel. Now a new message's attachment must be either the Storage
// path this app uploads to (chatMedia/{chatId}/{senderId}/<file>) or, for old
// app versions, the Firebase Storage download URL of exactly that path.
import { afterAll, beforeEach, describe, test } from 'vitest'
import { addDoc, collection, serverTimestamp } from 'firebase/firestore'
import { denied, makeHarness, ok } from './phase4a-helpers.mjs'

const h = makeHarness('p4a-attach')
const { adb, as } = h
const CHAT = 'alice_carol'
const base = (uid, extra) => ({ senderId: uid, text: '', read: false, edited: false, editedAt: null, deletedFor: [], reactions: {}, createdAt: serverTimestamp(), ...extra })
const send = (uid, extra, chatId = CHAT) => addDoc(collection(as(uid), `chats/${chatId}/messages`), base(uid, extra))
const legacyUrl = (chatId, uid, name, bucket = 'campinity-app.firebasestorage.app') =>
  `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(`chatMedia/${chatId}/${uid}/${name}`)}?alt=media&token=0f0e2c1a-1111-4222-8333-944455556666`

beforeEach(async () => {
  await h.reset()
  await h.seedUsers({ alice: {}, carol: {}, dave: {} })
  await adb.doc(`chats/${CHAT}`).set({ participants: ['alice', 'carol'], type: 'direct', status: 'accepted', requestedBy: null, pendingMessageCount: 0 })
  await adb.doc('chats/carol_dave').set({ participants: ['carol', 'dave'], type: 'direct', status: 'accepted', requestedBy: null, pendingMessageCount: 0 })
})
afterAll(() => h.close())

describe('exploits (refused)', () => {
  test.each([
    ['javascript:', 'javascript:alert(document.domain)'],
    ['data: HTML', 'data:text/html,<script>alert(1)</script>'],
    ['an external https page', 'https://phish.example/invoice.pdf'],
    ['another chat\'s path', 'chatMedia/carol_dave/carol/1-x.pdf'],
    ['another sender\'s path in this chat', `chatMedia/${CHAT}/carol/1-x.pdf`],
    ['a path outside chatMedia', 'stories/alice/s1/x.jpg'],
    ['a legacy URL for another chat', legacyUrl('carol_dave', 'alice', '1-x.pdf')],
    ['a lookalike host', `https://firebasestorage.googleapis.com.evil.example/v0/b/x/o/${encodeURIComponent(`chatMedia/${CHAT}/alice/1-x.pdf`)}?alt=media`]
  ])('file message with %s', (_n, url) => denied(send('alice', { type: 'file', fileUrl: url, fileName: 'invoice.pdf', fileSize: 10, mimeType: 'application/pdf' })))
  test('image message pointing at an external tracking image', () =>
    denied(send('alice', { type: 'image', imageUrl: 'https://tracker.example/pixel.png' })))
  test('voice message pointing at an external URL', () =>
    denied(send('alice', { type: 'voice', fileUrl: 'https://tracker.example/a.webm', durationSec: 3 })))
  test('a non-string attachment, or an oversized file name', async () => {
    await denied(send('alice', { type: 'image', imageUrl: { path: 'x' } }))
    await denied(send('alice', { type: 'file', fileUrl: `chatMedia/${CHAT}/alice/1-a.pdf`, fileName: 'x'.repeat(300), fileSize: 10, mimeType: 'application/pdf' }))
  })
})

describe('legitimate attachments (allowed)', () => {
  test('new app: Storage path of this chat and sender (image, file, voice)', async () => {
    await ok(send('alice', { type: 'image', imageUrl: `chatMedia/${CHAT}/alice/1700000000000-photo.jpg` }))
    await ok(send('alice', { type: 'file', fileUrl: `chatMedia/${CHAT}/alice/1700000000000-notes (final).pdf`, fileName: 'notes (final).pdf', fileSize: 2048, mimeType: 'application/pdf' }))
    await ok(send('alice', { type: 'voice', fileUrl: `chatMedia/${CHAT}/alice/1700000000000-voice.webm`, durationSec: 4 }))
  })
  test('old app versions: the Firebase Storage download URL of this chat and sender', async () => {
    await ok(send('alice', { type: 'image', imageUrl: legacyUrl(CHAT, 'alice', '1700000000000-photo.jpg') }))
    await ok(send('alice', { type: 'file', fileUrl: legacyUrl(CHAT, 'alice', '1700000000000-notes (final).pdf'), fileName: 'notes (final).pdf', fileSize: 2048, mimeType: 'application/pdf' }))
  })
  test('text, shared and call messages without attachments', async () => {
    await ok(send('alice', { type: 'text', text: 'hello' }))
    await ok(send('alice', { type: 'shared_post', sharedPayload: { referenceId: 'p1', referenceType: 'post' } }))
    await ok(send('alice', { type: 'call', callType: 'voice', callDurationSec: 30, callOutcome: 'completed' }))
  })
})
